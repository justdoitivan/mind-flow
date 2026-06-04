#!/bin/bash
# 心流 MindFlow - 一键启动
# 双击此文件或在终端运行即可

PORT=9527
DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "  🌊 心流 MindFlow 启动中..."
echo ""
echo "  📎 请在浏览器打开: http://localhost:$PORT"
echo "  💡 收藏这个地址到 Chrome 书签栏，以后随时打开"
echo ""
echo "  按 Ctrl+C 停止服务"
echo ""

# 优先用 npx serve, 其次用 python
if command -v npx &> /dev/null; then
  npx -y serve "$DIR" -l $PORT -s --no-clipboard 2>/dev/null
elif command -v python3 &> /dev/null; then
  cd "$DIR"
  python3 -m http.server $PORT
elif command -v python &> /dev/null; then
  cd "$DIR"
  python -m SimpleHTTPServer $PORT
else
  echo "  ❌ 需要安装 Node.js 或 Python"
  exit 1
fi
