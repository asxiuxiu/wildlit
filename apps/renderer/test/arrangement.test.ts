import { expect, it } from 'vitest';
import type { Idea } from '@inkframe/shared';
import { inOrder, seconds, sequence } from '../src/studio/arrangement';
import { formatNote, sheets, splitShots } from '../src/studio/worldFields';

function shot(id:string,duration:string):Idea {
  return { id,kind:'video',body:formatNote(sheets.video[0]!,{画面与动作:'从车窗向外看',时长:duration}),
    state:'kept',branch:'',time:'',origin:'author',turns:[id],check:false,touched:true,batch:id };
}

it('分镜时长遇到不确定项就停止推算，不能把后面镜头提前或隐去已知时长',() => {
  const shots = [shot('a','2.5 秒'), shot('b','3s'), shot('c','4')];
  expect(sequence(shots)).toEqual({total:9.5,shots:[
    {start:0,duration:2.5},{start:2.5,duration:3},{start:5.5,duration:4},
  ]});
  const partial = sequence([shots[0]!,shot('x','3-8秒'),shots[2]!]);
  expect(partial.total).toBeUndefined();
  expect(partial.shots[2]).toEqual({start:undefined,duration:4});
  for (const invalid of ['待定','-1','0','1分20秒','2次','一秒']) expect(seconds(invalid)).toBeUndefined();
});

it('按本机顺序预览，忽略已移除材料，后加入的内容稳定排在末尾，源数据次序不变',() => {
  const items = [shot('a','1'),shot('b','2'),shot('c','3')];
  expect(inOrder(items,['deleted','b']).map(i => i.id)).toEqual(['b','a','c']);
  expect(items.map(i => i.id)).toEqual(['a','b','c']);
});


it('按镜号拆出可编辑字段，兼容模型的 Markdown 列表与中文标点，未定时长不擅自估计',() => {
  const body = [
    '两段的区别只在光线。','### **镜头 1（2.5 秒）**','**画面：** 站台灯灭了。','- 景别与机位：俯拍近景','- 运镜：静止','- 声音：无',
    '镜头二（待定）','画面：末班车关门','动作：车窗从左至右滑过','音效：关门提示音',
  ].join('\r\n');
  expect(splitShots(body)).toEqual([
    {画面与动作:'站台灯灭了。',景别与机位:'俯拍近景',运镜:'静止',声音:'无',时长:'2.5 秒'},
    {画面与动作:'末班车关门\n车窗从左至右滑过',声音:'关门提示音',时长:'待定'},
  ]);
});

it('不猜测零散对话中提到的镜头，也不截断超过一次可保留数量的原话',() => {
  expect(splitShots('镜头 2 可以再慢一点吗？')).toEqual([]);
  expect(splitShots('镜头 2（3 秒）')).toEqual([]);
  const series = Array.from({length:25},(_,i) => '镜头 '+(i+1)+'（5秒）\n画面：空镜');
  expect(splitShots(series.join('\n'))).toEqual([]);
  expect(splitShots(series.slice(1).join('\n'))).toHaveLength(24);
});
