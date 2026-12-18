import * as T from 'three';
import type { TwinState } from './state';

const cube = new T.BoxGeometry();
const sphere = new T.SphereGeometry(1, 20, 14);
const tube = new T.CylinderGeometry(1, 1, 1, 16);
const inks = new Map<string, T.Material>();
const colors = { green: '#32ffac', amber: '#ffbc33', red: '#ff2156', off: '#17304a' };

function part(parent: T.Object3D, color: string, x: number, y: number, z: number, w: number, h: number, d: number, shape: T.BufferGeometry = cube) {
  if (!inks.has(color)) inks.set(color, color.startsWith('!')
    ? new T.MeshBasicMaterial({ color: color.slice(1) })
    : new T.MeshStandardMaterial({ color, roughness: .5, metalness: .12 }));
  const mesh = new T.Mesh(shape, inks.get(color));
  mesh.position.set(x,y,z);
  mesh.scale.set(w,h,d);
  parent.add(mesh);
  return mesh;
}

function sign(parent: T.Object3D, label: string, x: number, y: number, z: number, width: number, height: number, ink = '#fff', bg = '#08172e') {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = Math.round(768 * height / width);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle = ink;
  ctx.font = `bold ${c.height * .68}px Arial`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(label,384,c.height * .53,705);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const panel = new T.Mesh(new T.PlaneGeometry(width,height),new T.MeshBasicMaterial({map}));
  panel.position.set(x,y,z);
  parent.add(panel);
  return panel;
}

function terminal(scene: T.Scene, gate: string, flight: string) {
  scene.background = new T.Color('#a7deff');
  scene.add(new T.HemisphereLight(0xf0f6ff,0x8292bf,1.85));
  const sun = new T.DirectionalLight(0xfff3d4,2.3);
  sun.position.set(-6,10,-5);
  scene.add(sun);
  part(scene,'#527291',0,-.12,3,42,.22,14);
  const grid = new T.GridHelper(40,32,0x6f90ae,0x6f90ae);
  grid.position.y = .005;
  scene.add(grid);
  part(scene,'#7593ac',0,-.6,-15,50,.5,22);
  for (let i=-18;i<=18;i+=2) {
    part(scene,'#fff7ac',i,-.33,-6,1,.02,.08);
    part(scene,'#324765',i,3,-4,.07,6,.09);
  }
  for (const y of [.1, 3.8]) part(scene,'#233853',0,y,-4,40,.12,.15);
  for (let i=-12;i<=12;i+=4) {
    part(scene,'#d4e6f1',i,3,-3.8,.28,6,.28);
    part(scene,'#263f60',i,.25,-3.8,.34,.5,.34);
  }
  // Airside apron, independent of the simulated lane.
  const jet = new T.Group();
  scene.add(jet);
  jet.position.set(1,1.05,-8);
  part(jet,'#eef8ff',0,0,0,5.8,.72,.76,sphere);
  part(jet,'#1947a8',4.35,.85,0,1.2,2.3,.12).rotation.z=-.47;
  part(jet,'#2ec7ee',4.38,1.33,.07,1.26,.18,.02).rotation.z=-.47;
  for (let i=-4;i<4;i+=.32) part(jet,'#16325c',i,.17,.75*Math.sqrt(1-i*i/34),.15,.18,.06);
  part(jet,'#133858',-4.9,.2,.35,.78,.26,.26,sphere);
  for (const k of [-1,1]) {
    part(jet,'#ccdbe9',.85,-.25,k*2.1,1.28,.12,4.7).rotation.y=k*.43;
    const engine = part(jet,'#214db2',.06,-.47,k*1.9,.37,1.4,.37,tube);
    engine.rotation.z=Math.PI/2;
    part(jet,'#15223d',-.65,-.47,k*1.9,.03,.29,.29,sphere);
  }
  for(let x=-9;x<10;x+=.88) {
    if (x > -2 && x < 3) continue;
    part(scene,'#173363',x,.5,-2.86,.77,.14,.64);
    part(scene,'#255998',x,.85,-3.13,.77,.76,.12).rotation.x=-.19;
    part(scene,'#263855',x,.24,-2.86,.11,.48,.4);
  }
  for (const x of [-4.55,-2.15]) part(scene,'#203752',x,1.56,-2.45,.08,3.12,.08);
  part(scene,'#13233e',-3.35,2.43,-2.45,3.75,1.27,.22);
  sign(scene,gate,-4.38,2.45,-2.33,1.4,.94,'#081026','#ffcf1f');
  sign(scene,flight,-2.54,2.66,-2.33,1.95,.52);
  sign(scene,'BOARDING  →',-2.54,2.2,-2.33,1.95,.38,'#4ffaca');
  for(const side of [-1,1]) {
    for(let x=-8;x< -2;x+=1.5) {
      part(scene,'#253854',x,.46,side*1.08,.069,.92,.069,tube);
      part(scene,'#253854',x,.055,side*1.08,.21,.09,.21,tube);
      part(scene,'#ffbe20',x+.75,.78,side*1.08,1.48,.088,.04);
    }
    for(const x of [-3.15, 3.95, 4.55, 5.15]) {
      part(scene,'!#ceeeff',x,.02,.21*side,.12,.015,.55).rotation.y=-side*.78;
    }
  }
  part(scene,'#233b5e',.3,.018,0,5.75,.025,2.55);
  for (const x of [-2.59,3.19]) part(scene,'#ffcf36',x,.038,0,.07,.01,2.61);
}

function traveller(index: number, follower: boolean, name: string) {
  const body = new T.Group();
  const shirt = follower ? '#ff194b' : ['#ffc12d','#1882ff','#25ddbf','#8957ff'][index%4];
  const skin = ['#bf774c','#fac399','#884633','#e8ac75'][index%4];
  const legs: T.Group[] = [];
  part(body,'#253956',0,.059,.02,.53,.02,.31,sphere);
  part(body,shirt,0,1.05,0,.28,.42,.31,sphere);
  part(body,skin,.02,1.59,0,.225,.27,.218,sphere);
  part(body,'#292337',-.045,1.716,0,.245,.19,.23,sphere);
  part(body,skin,.225,1.56,0,.055,.05,.065,sphere);
  part(body,'#252237',.195,1.62,.117,.027,.028,.028,sphere);
  for (const dir of [-1,1]) {
    const leg = new T.Group();
    leg.position.set(0,.8,dir*.136);
    body.add(leg);
    legs.push(leg);
    part(leg,'#152848',0,-.34,0,.105,.69,.11,tube);
    part(leg,'#eef2fc',.064,-.68,0,.175,.082,.106,sphere);
    part(body,shirt,-.06,1.08,dir*.313,.098,.25,.1,sphere).rotation.z=-.3;
    part(body,skin,-.153,.83,dir*.32,.085,.15,.083,sphere);
  }
  if (!follower) {
    part(body,'#1d3551',-.26,1.06,0,.135,.29,.235,sphere);
    part(body,'#d9faff',-.29,.68,.35,.04,.43,.04).rotation.z=-.59;
    part(body,'#0c2454',-.53,.34,.36,.4,.53,.31).rotation.z=-.22;
    part(body,shirt,-.53,.32,.528,.26,.073,.02);
    for (const x of [-.66,-.4]) part(body,'#091736',x,.07,.36,.065,.065,.065,sphere);
  }
  const tag = sign(body,follower ? 'UNSCANNED' : name.split('/')[0],0,2.16,0,1.58,.32,'#fff',follower?'#e8214a':'#0b2454');
  tag.rotation.order='YXZ';
  tag.rotation.set(-.45,.31,0);
  const pass = new T.Group();
  body.add(pass);
  part(pass,'!#ffffff',0,0,0,.46,.02,.28);
  part(pass,'!#176fe8',-.16,.017,0,.12,.02,.28);
  for(let i=0;i<7;i++) part(pass,'#041023',i*.029,.019,0,.013,.015,.18);
  const arm=part(body,shirt,.23,1.17,-.24,.34,.089,.09,sphere);
  return {body,legs,pass,tag,arm};
}

export class Terminal {
  private scene = new T.Scene();
  private lens = new T.OrthographicCamera(-8,8,4,-4,.1,100);
  private renderer = new T.WebGLRenderer({antialias:true,alpha:false});
  private actors = new Map<string,ReturnType<typeof traveller>>();
  private leaves: {door:'entry'|'exit';side:number;mesh:T.Mesh}[]=[];
  private led = new T.MeshBasicMaterial();
  private last = 0;
  private timer = 0;
  private overhead = false;
  private light = new T.PointLight(0x00ffff,5,5);
  private scan = new T.PointLight(0x00eaff,0,2);
  private beam = new T.Mesh(new T.ConeGeometry(.29,.91,20,1,true),new T.MeshBasicMaterial({color:0x00eaff,transparent:true,opacity:.35,side:T.DoubleSide}));
  constructor(private host: HTMLElement, gate:string, flight:string) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    host.prepend(this.renderer.domElement);
    terminal(this.scene,gate,flight);
    this.light.position.set(.25,1.8,0);
    this.scene.add(this.light);
    this.scene.add(this.scan,this.beam);
    this.scan.position.set(-2.02,1.27,-.45);
    this.beam.position.set(-2.1,1.43,-.59);
    this.beam.rotation.x=-.84;
    const glass = new T.MeshPhongMaterial({ color:'#81edff',transparent:true, opacity:.54, shininess:90 });
    for(const side of [-1,1]) {
      const z=side*1.03;
      part(this.scene,'#0c203e',.3,.08,z,5.3,.12,.55);
      part(this.scene,'#cae4fa',.3,.42,z,5.16,.72,.42);
      part(this.scene,'#15365b',.3,.81,z,5.24,.12,.47);
      part(this.scene,'#fff',.3,.89,z,5.21,.042,.41).material=this.led;
      for (const [door,x] of [['entry',-1.69],['exit',2.29]] as const) {
        part(this.scene,'#132b4a',x,.71,z,.56,1.42,.5);
        part(this.scene,'#c2dcfa',x,1.41,z,.58,.082,.53);
        part(this.scene,'#fff',x,1.47,z,.55,.04,.5).material=this.led;
        const leaf = new T.Mesh(new T.BoxGeometry(.065,1.08,.82),glass);
        leaf.position.set(x,.66,side*.41);
        this.scene.add(leaf);
        this.leaves.push({door,side,mesh:leaf});
      }
    }
    for (const x of [-2.24,.66]) {
      part(this.scene,'#13375c',x,1.2,-.98,.17,1.17,.24);
      part(this.scene,'#071834',x,1.74,-.98,.58,.71,.18);
      part(this.scene,'!#23c1ff',x,1.74,-.88,.49,.55,.025);
      part(this.scene,'#061635',x,1.82,-.83,.123,.123,.07,sphere);
      part(this.scene,'!#c6fcff',x,1.59,-.85,.34,.042,.035);
    }
    sign(this.scene,'ENTRY   →',-1.68,.59,1.301,.94,.24);
    sign(this.scene,'EXIT   →',2.29,.59,1.301,.94,.24);
    sign(this.scene,`GATE   ${gate}`,.35,.51,1.254,1.76,.36,'#041334','#ffd230');
    const button=document.createElement('button');
    button.className='view-switch';
    button.textContent='Top view';
    button.onclick=()=>{
      this.overhead=!this.overhead;
      button.textContent=this.overhead?'3D view':'Top view';
    };
    host.appendChild(button);
  }

  draw(s:TwinState, time:number) {
    const elapsed = performance.now();
    const dt = Math.min(.15,(elapsed-this.last)/1000);
    this.last=elapsed;
    const {clientWidth:w,clientHeight:h}=this.host;
    if (!w || !h) return;
    const canvas=this.renderer.domElement;
    if (canvas.clientWidth!==w || canvas.clientHeight!==h || !this.timer) this.renderer.setSize(w,h);
    const half=Math.max(3.5,7*h/w);
    this.lens.left= -half*w/h; this.lens.right=-this.lens.left;
    this.lens.top=half; this.lens.bottom=-half;
    const scanning=[...s.people.values()].some(p=>p.phase==='scanning'&&!p.tailgater);
    this.beam.visible=scanning;
    this.scan.intensity=scanning ? 3+Math.sin(time/70) : 0;
    const target = scanning ? 1.32 : s.presence>0 ? 1.13 : 1;
    this.lens.zoom=T.MathUtils.damp(this.lens.zoom,this.overhead?1:target,2.4,dt);
    this.lens.position.set(...(this.overhead?[0,21,.01]:[5.6,9.5,17]) as [number,number,number]);
    this.lens.lookAt(-.18,1.16,-.45);
    this.lens.updateProjectionMatrix();
    const alarm=Object.values(s.alarms).some(Boolean);
    const hue = alarm?'red':s.light.color as keyof typeof colors;
    this.led.color.set(colors[hue]??colors.off);
    if (s.light.blink && time%500>250) this.led.color.multiplyScalar(.22);
    this.light.color.copy(this.led.color);
    this.light.intensity = alarm ? 15 : 3;
    for(const {mesh,door,side} of this.leaves) {
      const state=s.doors[door];
      const target=state.startsWith('OPEN')?1.22:state==='JAMMED'?.7:.41;
      mesh.position.z=T.MathUtils.damp(mesh.position.z,side*target,8,dt);
    }
    let queue=0;
    for (const p of s.people.values()) {
      const delay=time-p.changed;
      const end=['passed','turned_away','returned','gave_up','stepped_back'].includes(p.phase);
      const x=({scanning:p.tailgater?-2.8:-2.35, entering:-.75, mantrap:p.tailgater?-.77:.76, exiting:3.17,
        passed:p.tailgater?4.1:5.62, returning:-2.32, returned:-4, stepped_back:-3.81, gave_up:-4.2, turned_away:-4.33, held:.5} as Record<string,number>)[p.phase]??(-3.73-1.57*queue++);
      const z=end && p.phase!=='passed'?2.36:p.tailgater?.32:0;
      let actor=this.actors.get(p.id);
      if(!actor) {
        actor=traveller(this.actors.size,p.tailgater,p.name);
        this.actors.set(p.id,actor);
        this.scene.add(actor.body);
        actor.body.position.set(p.tailgater?-4:x-1.3,0,z);
      }
      const {body,legs,pass,tag,arm}=actor;
      body.visible=!end || delay<3200 || !!p.breach || (s.scenario?.id==='07-tailgating' && ['passed','stepped_back'].includes(p.phase));
      if (!body.visible) continue;
      const moving=Math.abs(body.position.x-x)>.09;
      body.position.x=T.MathUtils.damp(body.position.x,x,4.9,dt);
      body.position.z=T.MathUtils.damp(body.position.z,z,4,dt);
      body.position.y=moving?Math.abs(Math.sin(time*.012))*.065:0;
      tag.visible=!this.overhead && p.phase!=='queue';
      pass.visible=p.phase==='scanning'&&!p.tailgater;
      arm.visible=pass.visible;
      pass.position.set(.46,1.22+Math.sin(time*.006)*.04,-.33);
      pass.rotation.x=.32;
      body.rotation.y=T.MathUtils.damp(body.rotation.y,['returning','stepped_back','turned_away','returned','gave_up'].includes(p.phase)?Math.PI:0,6,dt);
      tag.rotation.y=.31-body.rotation.y;
      legs[0].rotation.z=moving?Math.sin(time*.012)*.46:0;
      legs[1].rotation.z=-legs[0].rotation.z;
    }
    this.renderer.render(this.scene,this.lens);
    this.timer=requestAnimationFrame(()=>this.draw(s,s.lastTs>0?time+Math.min(120,performance.now()-elapsed):time));
  }

  render(s:TwinState,now:number) {
    cancelAnimationFrame(this.timer);
    this.draw(s,now);
  }

  reset() {
    for(const {body,tag} of this.actors.values()) {
      this.scene.remove(body);
      (tag.material as T.MeshBasicMaterial).map?.dispose();
      tag.material.dispose();
      tag.geometry.dispose();
    }
    this.actors.clear();
  }
}
