import asyncio
import json
import os
import subprocess
import sys
from dotenv import load_dotenv
from openai import OpenAI

# 1. 載入 .env
load_dotenv()

cf_account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID")
cf_api_token = os.getenv("CLOUDFLARE_API_TOKEN")

if not cf_account_id or not cf_api_token:
    raise ValueError("❌ 找不到 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN！")

# 2. 連接 Cloudflare Workers AI Endpoint
openai_client = OpenAI(
    base_url=f"https://api.cloudflare.com/client/v4/accounts/{cf_account_id}/ai/v1",
    api_key=cf_api_token,
)

MODEL_NAME = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
# Other models you can find here: https://developers.cloudflare.com/workers-ai/models/

async def run_mcp_llm_demo(user_prompt: str):
    print(f"👤 [使用者指令]: \"{user_prompt}\"\n")

    current_dir = os.path.dirname(os.path.abspath(__file__))
    server_path = os.path.join(current_dir, "use your server .py file name here")
    
    process = xxxxxxxx
    )

    try:
        # 3. 獲取 MCP Server 工具清單 (What kind of tools you have??  Ask MCP server)
        req_tools = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "[which method????]"}) + "\n"
        process.stdin.write(req_tools)
        process.stdin.flush()
        
        raw_res = process.stdout.readline()
        if not raw_res.strip():
            print("❌ Server 啟動失敗：\n", process.stderr.read())
            return

        mcp_tools_res = json.loads(raw_res)
        available_tools = mcp_tools_res["result"]["tools"]
        
        # 4. 轉換 Schema   for LLM service to understand
        cf_tools = []
        for tool in available_tools:
            cf_tools.append({
                "type": "function",
                "function": {
                    "name": tool["name"],
                    "description": tool["description"],
                    "parameters": tool["inputSchema"]
                }
            })

        print("🔍 [MCP Client] 成功獲取 MCP 工具 Schema，傳送至 Cloudflare Workers AI...")

        # 5. 發送第一輪請求給 Cloudflare
        messages = [{"role": "user", "content": user_prompt}]
        
        response = openai_client.chat.completions.create(
            model=MODEL_NAME,
            messages=messages,
            tools=cf_tools,
            tool_choice="auto"
        )

        response_message = response.choices[0].message
        tool_calls = response_message.tool_calls

        # 6. 判斷是否觸發 Tool Call
        if tool_calls:
            # 💡 關鍵修復點 1：將 Assistant Message 包裝成標準 Dict，確保 content 為空字串而非 None
            assistant_msg_dict = {
                "role": "assistant",
                "content": response_message.content or "",  # 避免 None 造成 Cloudflare 400 Bad Input
                "tool_calls": [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.function.name,
                            "arguments": tc.function.arguments if isinstance(tc.function.arguments, str) else json.dumps(tc.function.arguments)
                        }
                    } for tc in tool_calls
                ]
            }
            messages.append(assistant_msg_dict)

            for tool_call in tool_calls:
                function_name = tool_call.function.name
                
                # 自動安全解析 Arguments
                if isinstance(tool_call.function.arguments, str):
                    function_args = json.loads(tool_call.function.arguments)
                else:
                    function_args = tool_call.function.arguments
                
                print(f"🤖 [Cloudflare AI 決策]: 呼叫 MCP 工具 '{function_name}'，參數: {function_args}")

                # 發送 MCP tools/call 請求
                mcp_call_req = json.dumps({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "[which method?????]",
                    "params": {
                        "name": function_name,
                        "arguments": function_args
                    }
                }) + "\n"
                
                process.stdin.write(mcp_call_req)
                process.stdin.flush()

                # 讀取 MCP Server 執行結果
                mcp_exec_res = json.loads(process.stdout.readline())
                result_text = mcp_exec_res["result"]["content"][0]["text"]
                print(f"⚙️ [MCP Server 執行結果]: {result_text}\n")

                # 💡 關鍵修復點 2：將 Tool 執行結果包裝成簡潔規範的字典格式加入 messages
                messages.append({
                    "role": "tool",
                    "tool_call_id": tool_call.id,
                    "name": function_name,
                    "content": str(result_text)  # 強制確保為純字串
                })

            # 發送第二輪請求讓 LLM 產生自然語言回答
            final_response = openai_client.chat.completions.create(
                model=MODEL_NAME,
                messages=messages
            )
            print(f"🤖 [Cloudflare AI 最終回答]: {final_response.choices[0].message.content}")

        else:
            print(f"🤖 [Cloudflare AI 最終回答]: {response_message.content}")

    finally:
        process.terminate()

if __name__ == "__main__":
    asyncio.run(run_mcp_llm_demo("Use your own sentence to test the smart home system, e.g., 'It's too hot, please set the AC to 73 degrees.' "))
