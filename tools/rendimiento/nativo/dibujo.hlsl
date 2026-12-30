// Pinta el enlace con las fórmulas de los materiales del lienzo (ver README.md).
#define PIECES 8
cbuffer Pose : register(b0) {
    float4 center[3];     // centro del aro en píxeles; z = 1 si existe; w del primero: ancho del borde suave
    float4 inverse[3];    // de píxeles a radios del aro, en los ejes de la cancha
    float4 ringColor;     // lineal, con su opacidad
    float4 lineColor;
    float4 style;         // medio grosor del aro (radios), brillo, borde difuminado y reloj del destello
    float4 path[18];      // dos tramos de nueve puntos: píxel y medio ancho hacia un lado
    float4 shadow[9];     // desplazamiento de la sombra en cada punto, de dos en dos
};
cbuffer Grass : register(b1) { float4 grass; float4 grassColor[32]; float4 grassSoft[32]; };
Texture2D<float> luma : register(t0);
Texture2D<float2> chroma : register(t1);
SamplerState soft : register(s0);

// `pieces`: qué partes pasan por ese cuadro. Bits 0 a 15, las de la línea; 16 a 18, los aros.
struct Point { float4 position : SV_POSITION; nointerpolation uint pieces : PARTS; };
Point vs(float2 at : POSITION,uint pieces : PARTS) {
    Point p={float4(at,0,1),pieces};
    return p;
}
float3 encode(float3 c) {
    return c<=0.0031308 ? c*12.92 : 1.055*pow(max(c,0),0.41666)-0.055;
}
// Pinta encima; color premultiplicado en sRGB, como mezcla el lienzo.
void over(inout float4 dst,float3 color,float a) {
    dst=float4(color*a,a)+dst*(1-a);
}
// Parte del píxel que cae entre dos bordes, según lo que hay hasta cada uno. Mide 1, o algo más
// si el lienzo vuelve a muestrear la imagen para aplicar la lente.
float band(float before,float after) {
    float h=0.5*center[0].w;
    return max(0,min(before,h)+min(after,h))/center[0].w;
}
float3 dim(float3 color,float u) { return color*lerp(0.6,1,smoothstep(0,0.6,u)); }

void ring(inout float4 dst,float2 p,int i) {
    float2 v=p-center[i].xy;
    float2 q=float2(dot(inverse[i].xy,v),dot(inverse[i].zw,v));
    float r=length(q), reach=min(style.x+0.24,0.98);
    if(center[i].z<=0 || r>1.5+reach) return;
    float t=saturate(1-abs(r-1)/reach);
    over(dst,encode(ringColor.rgb),ringColor.a*style.y*(0.35*t+0.65*t*t*t));
    float2 n=q/max(r,1e-5);
    float perPixel=max(length(n.x*inverse[i].xy+n.y*inverse[i].zw),1e-5);
    float trace=band((r-1+style.x)/perPixel,(1+style.x-r)/perPixel);
    float u=frac(atan2(-q.y,q.x)/6.2831853);
    over(dst,encode(dim(ringColor.rgb,u)),ringColor.a*trace);
}
float2 shift(int i) { return (i&1) ? shadow[i>>1].zw : shadow[i>>1].xy; }
// Cobertura de un tramo (x) y a qué altura de él (y).
float2 stretch(float2 p,int first,uint pieces,bool dark) {
    float sum=0, along=0;
    [loop] for(int k=0;k<PIECES;k++) {
        if(!(pieces>>k&1)) continue;
        float4 a=path[first+k], b=path[first+k+1];
        if(dark) { a.xy+=shift(first+k); b.xy+=shift(first+k+1); }
        float2 d=b.xy-a.xy;
        float len=length(d);
        if(len<1e-4) continue;
        d/=len;
        float2 v=p-a.xy;
        float s=dot(v,d), t=saturate(s/len);
        float part=band(s,len-s);
        if(part<=0) continue;
        float half0=abs(d.x*a.w-d.y*a.z), half1=abs(d.x*b.w-d.y*b.z);
        float w=lerp(half0,half1,t), side=abs(d.x*v.y-d.y*v.x);
        part*=band(w+side,w-side);
        sum+=part;
        along+=part*(k+t)/PIECES;
    }
    return float2(saturate(sum),along/max(sum,1e-5));
}
float ends(float u) {
    float hi=saturate(style.z), lo=saturate(style.z-0.3);
    return hi<=0 ? 1 : smoothstep(lo,hi,u)*smoothstep(lo,hi,1-u);
}
float4 drawing(float2 p,uint pieces) {
    float4 c=0;
    int i;
    [loop] for(i=0;i<3;i++) if(pieces>>(16+i)&1) ring(c,p,i);
    if(!(pieces&0xffff)) return c;
    for(i=0;i<2;i++) {
        float2 s=stretch(p,9*i,pieces>>8*i,true);
        over(c,0,s.x*0.25*lineColor.a*ends(s.y));
    }
    for(i=0;i<2;i++) {
        float2 s=stretch(p,9*i,pieces>>8*i,false);
        float x=saturate(s.y/0.75-style.w), y=x*(1-x);
        float3 rgb=lerp(dim(lineColor.rgb,s.y),1,64*y*y*y*0.35);
        over(c,encode(rgb),s.x*lineColor.a*ends(s.y));
    }
    return c;
}
// Cuánto tapa el vídeo al dibujo en ese píxel: 0 sobre el césped, 1 sobre un jugador.
float solid(int2 p) {
    p=clamp(p,0,int2(1279,719));
    float y=(luma.Load(int3(p,0))*255-16)/219;
    float2 uv=(chroma.SampleLevel(soft,(p+0.5)/float2(1280,720),0)*255-128)/224;
    float3 rgb=saturate(float3(y+1.5748*uv.y,y-0.187324*uv.x-0.468124*uv.y,y+1.8556*uv.x));
    float a=1;
    for(int i=0;i<int(grass.x);i++)
        a=min(a,smoothstep(grassColor[i].w,grassColor[i].w+grassSoft[i].x,distance(grassColor[i].rgb,rgb)));
    return a;
}
float covered(int2 p) {
    if(grass.x<1) return 0;
    float sum=0;
    [unroll] for(int y=-1;y<=1;y++) [unroll] for(int x=-1;x<=1;x++)
        sum+=solid(p+int2(x,y)*int(grass.y))*(x==0?2:1)*(y==0?2:1);
    return sum/16;
}
float4 visible(float2 p,uint pieces) {
    float4 c=drawing(p,pieces);
    if(c.a>0.002) c*=1-covered(int2(p));
    return c;
}
static const float3 K=float3(0.2126,0.7152,0.0722);
float4 psY(Point i):SV_Target {
    float4 c=visible(i.position.xy,i.pieces);
    return float4((16*c.a+219*dot(c.rgb,K))/255,0,0,c.a);
}
float4 psUV(Point i):SV_Target {
    float2 q=i.position.xy*2;
    float4 c=0.25*(visible(q+float2(-.5,-.5),i.pieces)+visible(q+float2(.5,-.5),i.pieces)+
                   visible(q+float2(-.5,.5),i.pieces)+visible(q+float2(.5,.5),i.pieces));
    float y=dot(c.rgb,K);
    return float4((128*c.a+224*float2((c.b-y)/1.8556,(c.r-y)/1.5748))/255,0,c.a);
}
