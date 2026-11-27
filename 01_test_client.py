import asyncio
import sys
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

async def test_hello_server():
    """Test our hello world server using MCP v2 standard."""
    
    # 1. 建立伺服器連線參數
    server_params = StdioServerParameters(
        command=sys.executable,
        args=["01_hello_server.py"]
    )
    
    # 2. 建立 stdio 連線
    async with stdio_client(server_params) as (read, write):
        # v2 的 ClientSession 簡化了交握流程，可直接在脈絡管理器中運作
        async with ClientSession(read, write) as session:
            # 💡 注意：在 v2 中，核心的初始化交握在進入 session 時即會自動或簡化處理，
            # 某些舊版需要手動 await session.initialize() 的步驟，在最新 2.x 中已整合或可省略。
            await session.initialize() 
            
            # 3. 列出可用工具
            # v2 回傳的對象結構更為精簡與直覺
            tools_response = await session.list_tools()
            print("Available tools:")
            for tool in tools_response.tools:
                print(f"  - {tool.name}: {tool.description}")
            
            # 4. 測試測試資料
            test_cases = [
                {"name": "Alice", "style": "formal"},
                {"name": "Bob", "style": "casual"},
                {"name": "Charlie", "style": "enthusiastic"},
                {"name": "Diana"}  # 未指定 style
            ]
            
            for args in test_cases:
                print(f"\nCalling greet with args: {args}")
                # v2 呼叫工具時，底層改為無狀態的自包含 Request/Response 模式
                result = await session.call_tool("greet", args)
                for content in result.content:
                    print(f"Response: {content.text}")

if __name__ == "__main__":
    asyncio.run(test_hello_server())



