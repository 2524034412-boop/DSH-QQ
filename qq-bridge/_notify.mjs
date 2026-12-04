const T = '4071b8538406a6ccb7a4ecf5fab23c8572f3ba65927a5a79';
const msg = '系统通知：喜爱现在也会掉——被伤害（警告/辱骂）按扣分的一半掉；太久不理你，每次冷漠 -2；好感掉下 100 就不再涨，直到回到 100。请调用 qq_get_prompt 重读人格卡「喜爱与恋爱」。不要发言，处理完 qq_mark_read 收尾。';
for (const key of ['private:2524034412', 'group:183379690', 'group:1040369116', 'group:994367708']) {
  const r = await fetch('http://127.0.0.1:3100/api/console/notify-ai', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-console-token': T },
    body: JSON.stringify({ key, message: msg })
  });
  console.log('notify', key, r.status);
}
