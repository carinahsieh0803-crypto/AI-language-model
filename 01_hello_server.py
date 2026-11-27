
from typing import Literal
from fastmcp import FastMCP

# 1. 初始化 FastMCP Server
mcp = FastMCP("hello-world-server")

# 2. 註冊 Tool（v2 會自動將型別提示與 Docstring 轉為 AI 看得懂的 Schema）
@mcp.tool()
def greet(name: str, style: Literal["formal", "casual", "enthusiastic"] = "casual") -> str:
    """Generate a personalized greeting.

    Args:
        name: The name of the person to greet.
        style: The style of greeting.
    """
    greetings = {
        "formal": f"Good day, {name}. I hope this message finds you well.",
        "casual": f"Hey {name}! How's it going?",
        "enthusiastic": f"OH MY GOD, HELLO {name}!!! SO GREAT TO SEE YOU!"
    }
    
    # 確保 style 安全性，若非預期則用 casual
    return greetings.get(style, greetings["casual"])

# 3. 啟動伺服器（底層會自動處理 stdio_server 與無狀態生命週期）
if __name__ == "__main__":
    mcp.run(transport="stdio")



