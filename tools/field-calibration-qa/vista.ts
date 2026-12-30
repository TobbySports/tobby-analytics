import { FieldCalibrationPlayer } from '../../frontend/src/app/core/services/rendering/binary-data/field-calibration-player';
import { fieldCalibrationVertices } from '../../frontend/src/app/core/services/rendering/tracking/field-calibration.overlay';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

// Comparación a escala 1:1 con el proyector y los segmentos del reproductor.
async function main(){
  const [a,b,out]=process.argv.slice(2);
  const players=[a,b].map(path=>new FieldCalibrationPlayer(JSON.parse(readFileSync(path,'utf8'))));
  const {videoWidth:w,videoHeight:h,startMs,endMs,videoPath}=players[0].file;
  if(players.some(({file:f})=>f.videoWidth!==w || f.videoHeight!==h || f.videoPath!==videoPath || Math.abs(f.startMs-startMs)>.001 || Math.abs(f.endMs-endMs)>.001)) throw Error('Fuentes o intervalos distintos');
  const fps=50, size=w*h*3, count=Math.floor((endMs-startMs)*fps/1000);
  const decoder=spawn('ffmpeg',['-v','error','-ss',String(startMs/1000),'-i',videoPath,'-an','-frames:v',String(count),'-vf','fps=50','-pix_fmt','rgb24','-f','rawvideo','-'],{stdio:['ignore','pipe','inherit']});
  const filter="crop=1280:960:0:0,drawbox=x=0:y=0:w=iw:h=40:c=0x101824:t=fill,drawbox=x=0:y=480:w=iw:h=40:c=0x101824:t=fill,drawtext=fontfile='C\\:/Windows/Fonts/segoeuib.ttf':text='ANTES     /     Recording 9':x=22:y=7:fontsize=22:fontcolor=white,drawtext=fontfile='C\\:/Windows/Fonts/segoeuib.ttf':text='AHORA     /     Calibración nueva':x=22:y=487:fontsize=22:fontcolor=0x24f0d0";
  if(w!==1280||h!==720)throw Error('Este encuadre es para el clip 720p de Recording 9');
  const enc=spawn('ffmpeg',['-v','error','-n','-f','rawvideo','-pix_fmt','rgb24','-s','1280x960','-r','50','-i','-','-vf',filter,'-an','-c:v','libx264','-crf','14','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',out],{stdio:['pipe','inherit','inherit']});
  const done=once(enc,'close');
  const frame=Buffer.alloc(size);
  let pos=0,n=0;
  for await(const chunk of decoder.stdout){
    let offset=0;
    while(offset<chunk.length){
      const amount=Math.min(size-pos,chunk.length-offset);
      chunk.copy(frame,pos,offset,offset+amount);pos+=amount;offset+=amount;
      if(pos!==size)continue;
      pos=0;
      const result=Buffer.alloc(w*960*3);
      for(const [j,p] of players.entries()){
        const start=(480*j+40)*w*3;
        frame.copy(result,start,120*w*3,560*w*3);
        const vertices=fieldCalibrationVertices(p,startMs+n*1000/fps);
        for(let i=0;i<vertices.length;i+=6){
          const x=(vertices[i]+.5)*w,y=(vertices[i+1]+.5)*h;
          const dx=(vertices[i+3]-vertices[i])*w,dy=(vertices[i+4]-vertices[i+1])*h;
          const steps=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))));
          for(let t=0;t<steps;t++){
            const u=Math.floor(x+dx*t/steps),v=Math.floor(y+dy*t/steps)-120;
            if(u<0||u>=w||v<0||v>=440)continue;
            const k=start+(v*w+u)*3;
            result[k]=36;result[k+1]=240;result[k+2]=208;
          }
        }
      }
      if(!enc.stdin.write(result))await once(enc.stdin,'drain');
      n++;
    }
  }
  enc.stdin.end();
  if((await done)[0]!==0||n!==count)throw Error('Salida incompleta '+n+'/'+count);
  console.log(n,'cuadros comparados');
}
main().catch(e=>{console.error(e);process.exit(1)});
