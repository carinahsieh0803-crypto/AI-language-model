import sys
import json
import asyncio

# 1. 宣告全域狀態字典 (修復 NameError: name 'state' is not defined)
state = {
    "current_temp": put a temperature value here,    # Or you can get the current_temperature from a sensor, but for this demo, we just use a fixed value
    "target_temp": put a temperature value here,     # You can set the target temperature to a default value, e.g., 72.0 which is a comfortable room temperature
    "heating": True or False,   # Default should be false, becuase you don't turn on them
    "cooling": True or False    # Default should be false
}

async def handle_request(line: str):
    if not line.strip():
        return

    try:
        request = json.loads(line)
        req_id = request.get("id")
        method = request.get("method")
        params = request.get("params", {})

        # --- MCP 方法處理 ---
        if method == "[????????]":
            response = {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "tools": [{
                        "name": "set_temperature",
                        "description": "設定溫控器目標溫度",
                        "inputSchema": {
                            "type": "object",
                            "properties": {"target_temp": {"type": "number"}},
                            "required": ["target_temp"]
                        }
                    }]
                }
            }
        elif method == "[????????]":
            if params.get("name") == "set_temperature":
                raw_target = params.get("arguments", {}).get("target_temp")
                        
                # 💡 防禦性寫法：強制轉型為 float 
                try:
                    target = float(raw_target)
                except (ValueError, TypeError):
                    target = 72.0  # 轉型失敗時的預設值

                state["target_temp"] = target
                            
                # 簡單控制邏輯：若目標溫度大於當前溫度則開啟加熱    [CAN YOU ADD COOLING LOGIC HERE?]
                if state["target_temp"] > state["current_temp"]:
                    state["heating"] = True
                    state["cooling"] = False
                elif ......
                    state["heating"] = False
                    state["cooling"] = True
                else:
                    ....
                    ....

                # 回傳成功的詳細狀態
                status_msg = f"🌡️ 溫度設定成功！目前目標溫度：{state['target_temp']}°F，模式：{'加熱中' if state['heating'] else '冷氣中' if state['cooling'] else '待機'}"
                
                response = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": ?????? }]
                    }
                }
            else:
                response = {
                    "jsonrpc": "2.0", "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {params.get('name')}"}
                }
        else:
            response = {
                "jsonrpc": "2.0", "id": req_id,
                "error": {"code": -32601, "message": "Method not found"}
            }

        # 將處理結果輸出給 Client (STDIO)
        print(json.dumps(response), flush=True)

    except Exception as e:
        # 捕捉 Exception 並回傳 JSON-RPC Error 格式，避免 Server 直接當掉
        error_response = {
            "jsonrpc": "2.0",
            "id": request.get("id") if 'request' in locals() else None,
            "error": {"code": -32000, "message": str(e)}
        }
        print(json.dumps(error_response), flush=True)

async def main():
    while True:
        line = await asyncio.to_thread(sys.stdin.readline)
        if not line:
            break
        await handle_request(line)

if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(main())