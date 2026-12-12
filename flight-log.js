import { AU_KM, BODIES } from './astronomy-model.js';

// An original compressed flight log. Only the crisis years are references.
// The AU waypoints, orbital station and long cruise are narrative estimates.
const chapters = {
  elevator:  [2044, 1, '太空电梯', '赤道上空，升降舱正把第一批建造者送往太空。'],
  lunar:     [2058, 1, '月球危机', '月球轨道失稳，地面阵列转入应急模式。'],
  ignite:    [2058, 1, '应急点火', '首批发动机分区点火，地球开始避开月球碎片带。'],
  voyage:    [2065, 1.1, '离轨加速', '地球停止自转。蓝线指向外太阳系，橙色虚线标记原轨道。'],
  station:   [2070, 2.8, '深空环站', '在地球与木星的轨道之间，环站伴随地球飞行。'],
  jupiter:   [2075, 5.2, '木星借力', '地球掠过木星，借引力转向外太阳系。'],
  solar:     [2078, 8.4, '氦闪预警', '回望太阳，远处的光点异常增亮。地球仍在向外飞行。'],
  centuries: [2165, 108, '百年航行', '离开故土的轨道已有一个世纪。太阳渐渐融入星群。'],
};
export const logbook = Object.keys(chapters);
export const flights = Object.fromEntries(Object.entries(chapters).map(([id, [year, au, title, text]]) =>
  [id, {year, au, title, text}]));
Object.assign(flights, {
  standby: {year:2044, au:1, title:'启航计划', text:'前传档案'},
  ready: {...flights.lunar, title:'等待点火指令', text:'月球轨道继续降低，首批 7,000 台发动机已同步。'},
  depart: {...flights.voyage, title:'全阵列接力', text:'自转制动结束，推进阵列接力加速，地球驶离原轨道。'},
});

export const intro = {
  elevator:[6, 'lunar'], lunar:[6, 'ready'], ignite:[7, 'depart'], depart:[7, 'voyage'],
};

export function flightFrame(phase, age, exploring = false, reduced = false) {
  const chapter = flights[phase];
  const duration = exploring ? 3.5 : (intro[phase]?.[0] ?? 3.5);
  const t = reduced ? 1 : Math.min(1, age / duration);
  const smooth = t * t * (3 - 2 * t);
  const ice = {standby:0, elevator:0, lunar:.28*smooth, ready:.28,
    ignite:.28 + .22*smooth, depart:.5 + .5*smooth}[phase] ?? 1;
  const ignition = {standby:0, elevator:0, lunar:0, ready:0,
    ignite:.7*smooth, depart:.7+.3*smooth}[phase] ?? 1;
  const years = phase === 'centuries' && !reduced ? Math.min(400, Math.max(0, age - duration) * 9) : 0;
  const au = phase === 'depart' ? 1 + .1*smooth : chapter.au + years * 1.4;
  const solarRadius = Math.asin(BODIES.Sun.radius / (au * AU_KM));
  return { phase, t, ice, ignition, au, solarRadius, year:chapter.year + Math.floor(years) };
}
