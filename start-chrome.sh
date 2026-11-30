#!/bin/bash
# 用调试端口启动 Chrome，供 pokernow-gpt 辅助模式连接。
# 使用方法：在终端运行  ./start-chrome.sh
# 然后在打开的 Chrome 里进入 PokerNow 游戏并手动坐下，
# 再运行 npx tsx app/index.ts 即可。

PORT=9222
PROFILE_DIR="/tmp/pokernow-chrome-profile"

if [[ "$OSTYPE" == "darwin"* ]]; then
    CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
elif command -v google-chrome-stable > /dev/null 2>&1; then
    CHROME="google-chrome-stable"
elif command -v google-chrome > /dev/null 2>&1; then
    CHROME="google-chrome"
elif command -v chromium > /dev/null 2>&1; then
    CHROME="chromium"
elif command -v chromium-browser > /dev/null 2>&1; then
    CHROME="chromium-browser"
elif command -v brave > /dev/null 2>&1; then
    CHROME="brave"
else
    echo "❌ Error: Google Chrome / Chromium not found on system."
    exit 1
fi

# If the port is already in use, keep the existing session so the player doesn't lose their table
if lsof -ti tcp:$PORT > /dev/null 2>&1; then
    echo "✅ Chrome is already running on port $PORT. Using existing browser window."
    exit 0
fi

echo "🚀 Starting dedicated Chrome for PokerNow (port $PORT)..."

# Launch Chrome with isolated profile and redirect logs so they don't spam the terminal
"$CHROME" \
    --remote-debugging-port=$PORT \
    --user-data-dir="$PROFILE_DIR" \
    --start-maximized \
    --window-size=1920,1080 \
    --disable-features=Vulkan \
    --no-first-run \
    --no-default-browser-check \
    "https://www.pokernow.com" > /tmp/pokernow-chrome.log 2>&1 &

# 等待 Chrome 启动并监听端口
for i in $(seq 1 10); do
    sleep 1
    if lsof -ti tcp:$PORT > /dev/null 2>&1; then
        echo "✅ Chrome 已就绪！请在浏览器里："
        echo "   1. 进入你的 PokerNow 游戏"
        echo "   2. 手动坐下（点 SIT，填名字和筹码）"
        echo "   3. 等主持人批准"
        echo ""
        echo "   然后运行：npx tsx app/index.ts"
        exit 0
    fi
done

echo "⚠️  Chrome 启动超时，请手动检查是否打开。"
