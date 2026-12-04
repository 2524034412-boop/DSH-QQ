' 常驻看门狗（隐藏启动）。
' 存在意义：定时任务只跑 --once（10 分钟一次），响应太慢；
' 常驻版是 1 分钟一次，桥接一掉就能拉起来。
Dim fso, sh, base, node
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
node = "C:\Users\25240\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
If Not fso.FileExists(node) Then node = "node"
sh.CurrentDirectory = base
sh.Run """" & node & """ """ & base & "\scripts\watchdog.mjs""", 0, False
