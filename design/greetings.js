// Hours use the visitor's local clock. Each period has four simple greetings.
export const periods = [
  {id:'dawn',start:5,end:8,lines:[['晨光熹微','又是元气的一天呢'],['早呀','今天也要记得吃早餐哦'],['天亮啦','伸个懒腰，慢慢起床吧'],['清晨好','新的一天，准备好了吗？']]},
  {id:'morning',start:8,end:11,lines:[['早上好','要不要喝一杯咖啡？'],['早上好','今天有什么安排呀？'],['上午好','喝点水，再接着忙吧'],['早呀','愿你今天有个好心情']]},
  {id:'noon',start:11,end:17,lines:[['午安','要不要考虑休息一下？'],['中午好','吃饭了吗？别饿着自己哦'],['下午好','累了就起来走走吧'],['午安','歇一会儿，事情可以慢慢做']]},
  {id:'evening',start:17,end:23,lines:[['晚上好','睡前喝杯牛奶有助于睡眠哦'],['晚上好','今天辛苦啦，放松一下吧'],['晚安呀','今天有没有遇到什么开心的事？'],['晚上好','忙完就早点休息哦']]},
  {id:'night',start:23,end:5,lines:[['早点休息哦',''],['还没睡呀','明天再忙也来得及哦'],['夜深啦','放下手机，准备睡觉吧'],['该睡啦','好好休息，明天见']]},
];
export function currentPeriod(date=new Date()) {
  const hour=date.getHours();
  return periods.find(p=>p.start<p.end?hour>=p.start&&hour<p.end:hour>=p.start||hour<p.end);
}
