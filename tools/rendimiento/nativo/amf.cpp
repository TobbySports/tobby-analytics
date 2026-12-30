// Adaptador mínimo del SDK AMF para el banco Rust. Windows x64, VP9 720p50.
#include <windows.h>
#include <d3d11.h>
#include <wrl/client.h>
#include <cstdio>
#include <stdexcept>
#include <vector>
#include <deque>
#include <cmath>
#include "core/Factory.h"
#include "components/VideoDecoderUVD.h"
#include "components/VideoEncoderVCE.h"
using namespace amf;
using Microsoft::WRL::ComPtr;
#define CHECK(x) do { auto code = (x); if (code != 0) { fprintf(stderr, "%d: %s = %08x\n",__LINE__,#x,(unsigned)code); throw std::runtime_error(#x); } } while(0)

// Lo que manda la app por cuadro (native-clip.ts) y el recorte del césped del vídeo.
constexpr unsigned PoseFloats=144, GrassFloats=4+32*8;
constexpr int Rings=3, Vertices=18, Pieces=8;
// La imagen se reparte en cuadros de este lado y solo se pintan los que toca algún dibujo.
constexpr int Tile=8, TilesX=1280/Tile, TilesY=720/Tile;
struct Corner { float x,y; unsigned pieces; };
// Sombreadores de dibujo.hlsl ya compilados (compilar.cmd): hacerlo al arrancar tomaba más de 10 s.
#include "vs.h"
#include "psY.h"
#include "psUV.h"

struct Video {
    AMFContextPtr ctx;
    AMFComponentPtr dec,enc;
    ID3D11Device *dev=nullptr;
    ComPtr<ID3D11DeviceContext> dc;
    ComPtr<ID3D11VertexShader> vs;
    ComPtr<ID3D11PixelShader> ps[2];
    ComPtr<ID3D11BlendState> blend;
    ComPtr<ID3D11Buffer> params,grass,corners;
    ComPtr<ID3D11InputLayout> layout;
    std::vector<unsigned> tiles;
    std::vector<Corner> mesh;
    ComPtr<ID3D11SamplerState> soft;
    ComPtr<ID3D11Texture2D> backdrop;
    ComPtr<ID3D11ShaderResourceView> planes[2];
    FILE *out=nullptr;
    unsigned count=0,written=0;
    ~Video(){
        if(enc) enc->Terminate();
        if(dec) dec->Terminate();
        if(ctx) ctx->Terminate();
        if(out) fclose(out);
    }
    void init(const wchar_t *path,const float *colors) {
        auto mod=LoadLibraryExW(L"amfrt64.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
        auto start=(AMFInit_Fn)GetProcAddress(mod,"AMFInit");
        if(!start) throw std::runtime_error("Falta AMF");
        AMFFactory *factory=nullptr;
        CHECK(start(AMF_FULL_VERSION,&factory));
        CHECK(factory->CreateContext(&ctx));
        CHECK(ctx->InitDX11(nullptr));
        dev=(ID3D11Device*)ctx->GetDX11Device();
        dev->GetImmediateContext(&dc);
        CHECK(factory->CreateComponent(ctx,AMFVideoDecoderHW_VP9,&dec));
        CHECK(dec->SetProperty(AMF_VIDEO_DECODER_REORDER_MODE,AMF_VIDEO_DECODER_MODE_LOW_LATENCY));
        CHECK(dec->SetProperty(AMF_VIDEO_DECODER_LOW_LATENCY,true));
        CHECK(dec->Init(AMF_SURFACE_NV12,1280,720));
        CHECK(factory->CreateComponent(ctx,AMFVideoEncoderVCE_AVC,&enc));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_USAGE,AMF_VIDEO_ENCODER_USAGE_TRANSCODING));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_QUALITY_PRESET,AMF_VIDEO_ENCODER_QUALITY_PRESET_SPEED));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_FRAMERATE,AMFConstructRate(50,1)));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_B_PIC_PATTERN,0));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_RATE_CONTROL_METHOD,AMF_VIDEO_ENCODER_RATE_CONTROL_METHOD_CBR));
        CHECK(enc->SetProperty(AMF_VIDEO_ENCODER_TARGET_BITRATE,7488000));
        CHECK(enc->Init(AMF_SURFACE_NV12,1280,720));
        CHECK(dev->CreateVertexShader(g_vs,sizeof(g_vs),nullptr,&vs));
        D3D11_INPUT_ELEMENT_DESC fields[]={
            {"POSITION",0,DXGI_FORMAT_R32G32_FLOAT,0,0,D3D11_INPUT_PER_VERTEX_DATA,0},
            {"PARTS",0,DXGI_FORMAT_R32_UINT,0,8,D3D11_INPUT_PER_VERTEX_DATA,0}};
        CHECK(dev->CreateInputLayout(fields,2,g_vs,sizeof(g_vs),&layout));
        CHECK(dev->CreatePixelShader(g_psY,sizeof(g_psY),nullptr,&ps[0]));
        CHECK(dev->CreatePixelShader(g_psUV,sizeof(g_psUV),nullptr,&ps[1]));
        D3D11_BUFFER_DESC bd={PoseFloats*4,D3D11_USAGE_DEFAULT,D3D11_BIND_CONSTANT_BUFFER};
        CHECK(dev->CreateBuffer(&bd,nullptr,&params));
        bd.ByteWidth=GrassFloats*4;
        D3D11_SUBRESOURCE_DATA initial={colors};
        CHECK(dev->CreateBuffer(&bd,&initial,&grass));
        bd={sizeof(Corner)*6*TilesX*TilesY,D3D11_USAGE_DYNAMIC,D3D11_BIND_VERTEX_BUFFER,D3D11_CPU_ACCESS_WRITE};
        CHECK(dev->CreateBuffer(&bd,nullptr,&corners));
        D3D11_SAMPLER_DESC sampler={D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT,D3D11_TEXTURE_ADDRESS_CLAMP,D3D11_TEXTURE_ADDRESS_CLAMP,D3D11_TEXTURE_ADDRESS_CLAMP};
        sampler.ComparisonFunc=D3D11_COMPARISON_NEVER;
        CHECK(dev->CreateSamplerState(&sampler,&soft));
        D3D11_BLEND_DESC desc={};
        desc.RenderTarget[0]={TRUE,D3D11_BLEND_ONE,D3D11_BLEND_INV_SRC_ALPHA,D3D11_BLEND_OP_ADD,
            D3D11_BLEND_ONE,D3D11_BLEND_ZERO,D3D11_BLEND_OP_ADD,D3D11_COLOR_WRITE_ENABLE_ALL};
        CHECK(dev->CreateBlendState(&desc,&blend));
        CHECK(_wfopen_s(&out,path,L"wbx"));
    }
    // Anota en cada cuadro qué piezas lo tocan y arma los que no están vacíos.
    void mark(const float *pose){
        tiles.assign(TilesX*TilesY,0);
        mesh.clear();
        auto cover=[&](float x0,float y0,float x1,float y1,unsigned piece){
            // Margen por el borde suave y por el color, que va a media resolución. Lejos de la
            // imagen un entero se desborda.
            auto at=[](float v){ return int(floorf(max(-10000.f,min(10000.f,v))/Tile)); };
            for(int y=max(0,at(y0-3));y<=min(TilesY-1,at(y1+3));y++)
                for(int x=max(0,at(x0-3));x<=min(TilesX-1,at(x1+3));x++) tiles[y*TilesX+x]|=piece;
        };
        const float *inverse=pose+4*Rings, *style=pose+8*Rings+8, *path=style+4, *shadow=path+4*Vertices;
        for(int j=0;j<Rings;j++){
            auto c=pose+4*j, m=inverse+4*j;
            float det=fabsf(m[0]*m[3]-m[1]*m[2]);
            if(c[2]<=0 || det<1e-12f) continue;
            float size=1+min(style[0]+0.24f,0.98f);
            float dx=size*sqrtf(m[3]*m[3]+m[1]*m[1])/det, dy=size*sqrtf(m[2]*m[2]+m[0]*m[0])/det;
            cover(c[0]-dx,c[1]-dy,c[0]+dx,c[1]+dy,1u<<(16+j));
        }
        for(int k=0;k<2*Pieces;k++){
            // Cada tramo tiene un punto más que partes.
            int first=k+k/Pieces;
            float x0=1e9f,y0=1e9f,x1=-1e9f,y1=-1e9f;
            for(int j=first;j<first+2;j++) for(int dark=0;dark<2;dark++){
                auto v=path+4*j, d=shadow+2*j;
                float x=v[0]+dark*d[0], y=v[1]+dark*d[1];
                x0=min(x0,x-fabsf(v[2])); x1=max(x1,x+fabsf(v[2]));
                y0=min(y0,y-fabsf(v[3])); y1=max(y1,y+fabsf(v[3]));
            }
            cover(x0,y0,x1,y1,1u<<k);
        }
        for(int y=0;y<TilesY;y++) for(int x=0;x<TilesX;x++){
            unsigned pieces=tiles[y*TilesX+x];
            if(!pieces) continue;
            float l=2.f*x/TilesX-1, r=2.f*(x+1)/TilesX-1, t=1-2.f*y/TilesY, b=1-2.f*(y+1)/TilesY;
            for(auto c:{Corner{l,t,pieces},Corner{r,t,pieces},Corner{l,b,pieces},Corner{l,b,pieces},Corner{r,t,pieces},Corner{r,b,pieces}}) mesh.push_back(c);
        }
    }
    AMFSurfacePtr compose(AMFSurfacePtr frame,const float *pose){
        auto src=(ID3D11Texture2D*)frame->GetPlaneAt(0)->GetNative();
        D3D11_TEXTURE2D_DESC td={}; src->GetDesc(&td);
        if(count==0) fprintf(stderr,"NV12 %ux%u array=%u format=%d\n",td.Width,td.Height,td.ArraySize,td.Format);
        if(td.ArraySize!=1 || td.Format!=DXGI_FORMAT_NV12 || td.Width<1280 || td.Height<720)
            throw std::runtime_error("Superficie incompatible");
        td.Width=1280; td.Height=720; td.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
        td.MiscFlags=0;
        ComPtr<ID3D11Texture2D> dst;
        CHECK(dev->CreateTexture2D(&td,nullptr,&dst));
        D3D11_BOX box={0,0,0,1280,720,1};
        dc->CopySubresourceRegion(dst.Get(),0,0,0,0,src,0,&box);
        if(!backdrop) {
            td.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            CHECK(dev->CreateTexture2D(&td,nullptr,&backdrop));
            D3D11_SHADER_RESOURCE_VIEW_DESC sd={};
            sd.ViewDimension=D3D11_SRV_DIMENSION_TEXTURE2D;
            sd.Texture2D.MipLevels=1;
            for(int i=0;i<2;i++){
                sd.Format=i?DXGI_FORMAT_R8G8_UNORM:DXGI_FORMAT_R8_UNORM;
                CHECK(dev->CreateShaderResourceView(backdrop.Get(),&sd,&planes[i]));
            }
        }
        dc->CopyResource(backdrop.Get(),dst.Get());
        ID3D11ShaderResourceView* views[2]={planes[0].Get(),planes[1].Get()};
        dc->PSSetShaderResources(0,2,views);
        dc->PSSetSamplers(0,1,soft.GetAddressOf());
        dc->UpdateSubresource(params.Get(),0,nullptr,pose,0,0);
        dc->VSSetShader(vs.Get(),nullptr,0);
        dc->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ID3D11Buffer* buffers[2]={params.Get(),grass.Get()};
        dc->PSSetConstantBuffers(0,2,buffers);
        dc->OMSetBlendState(blend.Get(),nullptr,~0u);
        mark(pose);
        if(!mesh.empty()) {
            D3D11_MAPPED_SUBRESOURCE map;
            CHECK(dc->Map(corners.Get(),0,D3D11_MAP_WRITE_DISCARD,0,&map));
            memcpy(map.pData,mesh.data(),mesh.size()*sizeof(Corner));
            dc->Unmap(corners.Get(),0);
            unsigned stride=sizeof(Corner), offset=0;
            dc->IASetInputLayout(layout.Get());
            dc->IASetVertexBuffers(0,1,corners.GetAddressOf(),&stride,&offset);
        }
        for(int i=0;i<2 && !mesh.empty();i++){
            D3D11_RENDER_TARGET_VIEW_DESC rd={};
            rd.Format=i?DXGI_FORMAT_R8G8_UNORM:DXGI_FORMAT_R8_UNORM;
            rd.ViewDimension=D3D11_RTV_DIMENSION_TEXTURE2D;
            ComPtr<ID3D11RenderTargetView> rt;
            CHECK(dev->CreateRenderTargetView(dst.Get(),&rd,&rt));
            D3D11_VIEWPORT vp={0,0,float(1280>>i),float(720>>i),0,1};
            dc->RSSetViewports(1,&vp);
            dc->OMSetRenderTargets(1,rt.GetAddressOf(),nullptr);
            dc->PSSetShader(ps[i].Get(),nullptr,0);
            dc->Draw(unsigned(mesh.size()),0);
        }
        dc->OMSetRenderTargets(0,nullptr,nullptr);
        ID3D11ShaderResourceView* empty[2]={};
        dc->PSSetShaderResources(0,2,empty);
        dc->Flush();
        AMFSurfacePtr surface;
        CHECK(ctx->CreateSurfaceFromDX11Native(dst.Get(),&surface,nullptr));
        surface->SetPts(count*200000LL);
        surface->SetDuration(200000);
        return surface;
    }
    bool pull(){
        AMFDataPtr data;
        auto rc=enc->QueryOutput(&data);
        if(rc==AMF_EOF) return true;
        if(rc!=AMF_REPEAT) CHECK(rc);
        if(data) {
            AMFBufferPtr bytes(data);
            if(!bytes || fwrite(bytes->GetNative(),1,bytes->GetSize(),out)!=bytes->GetSize()) throw std::runtime_error("Error de escritura");
            written++;
        }
        return false;
    }
    std::deque<std::pair<unsigned long long,const float*>> queue;
    bool process(){
        AMFDataPtr data;
        auto rc=dec->QueryOutput(&data);
        if(rc==AMF_REPEAT || rc==AMF_EOF) return false;
        CHECK(rc);
        if(!data) return false;
        if(queue.empty()) throw std::runtime_error("Cuadro extra");
        auto [pts,pose]=queue.front();queue.pop_front();
        if(data->GetPts()!=pts*10000) {
            fprintf(stderr,"PTS %lld esperado %llu\n", data->GetPts(),pts*10000);
            throw std::runtime_error("PTS incorrecto");
        }
        if(!pose) return true;
        auto surface=compose(AMFSurfacePtr(data),pose);
        auto timeout=GetTickCount64()+5000;
        for(;;){
            auto status=enc->SubmitInput(surface);
            if(status!=AMF_INPUT_FULL){ CHECK(status); break; }
            pull();
            if(GetTickCount64()>timeout) throw std::runtime_error("Timeout AMF");
        }
        count++;
        pull();
        return true;
    }
    void packet(const unsigned char *bytes,unsigned len,unsigned long long pts,const float *pose){
        AMFBufferPtr buf;
        CHECK(ctx->AllocBuffer(AMF_MEMORY_HOST,len,&buf));
        memcpy(buf->GetNative(),bytes,len);
        buf->SetPts(pts*10000);
        buf->SetDuration(200000);
        auto timeout=GetTickCount64()+5000;
        for(;;){
            auto rc=dec->SubmitInput(buf);
            if(rc!=AMF_INPUT_FULL){ CHECK(rc); break; }
            if(!process()) Sleep(1);
            if(GetTickCount64()>timeout) throw std::runtime_error("Timeout VP9");
        }
        queue.emplace_back(pts,pose);
        while(process()){}
    }
};
extern "C" Video *open_video(const wchar_t *path,const float *colors){
    auto v=new Video();
    try { v->init(path,colors); return v; }
    catch(const std::exception &e){ fprintf(stderr,"%s\n",e.what()); delete v; return nullptr; }
}
extern "C" int packet(Video *v,const unsigned char *b,unsigned len,unsigned long long pts,const float *p){
    try { v->packet(b,len,pts,p); return 0; }
    catch(const std::exception &e){ fprintf(stderr,"%s\n",e.what()); return 1; }
}
extern "C" int close_video(Video *v){
    int fail=1;
    try {
        auto deadline=GetTickCount64()+10000;
        CHECK(v->dec->Drain());
        while(!v->queue.empty() && GetTickCount64()<deadline) if(!v->process()) Sleep(1);
        if(!v->queue.empty()) throw std::runtime_error("Cuadros pendientes");
        CHECK(v->enc->Drain());
        while(!v->pull() && GetTickCount64()<deadline) Sleep(1);
        fail=v->count!=v->written || fflush(v->out)!=0;
    } catch(const std::exception &e) {fprintf(stderr,"Cierre: %s\n",e.what());}
    fprintf(stderr,"Procesados %u, escritos %u, pendientes %zu\n",v->count,v->written,v->queue.size());
    delete v;
    return fail;
}
