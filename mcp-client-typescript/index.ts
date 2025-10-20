import { MessageParam, Tool } from "@anthropic-ai/sdk/resources/messages.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import readline from "readline/promises";
import dotenv from "dotenv";
import { AzureOpenAI } from "openai";
dotenv.config({
  path: "/Users/wangxinyu/Desktop/mcp-learning/mcp-client-typescript/.env",
});
const AZURE_ENDPOINT = process.env.AZURE_ENDPOINT!;
const AZURE_API_KEY = (process.env.AZURE_API_KEY ??
  process.env.AZURE_OPENAI_API_KEY)!;
const AZURE_MODEL = process.env.AZURE_MODEL!;

const client = new AzureOpenAI({
  apiKey: AZURE_API_KEY,
  endpoint: AZURE_ENDPOINT,
  apiVersion: "2024-08-01-preview",
});

class MCPClient {
  private mcp: Client;
  private transport: StdioClientTransport | null = null;
  private tools: Tool[] = [];
  private history: MessageParam[] = [];

  constructor() {
    this.mcp = new Client({
      name: "mcp-client-cli",
      version: "1.0.0",
    });
  }

  async connectToServer(serverScriptPath: string) {
    try {
      this.transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverScriptPath],
      });

      await this.mcp.connect(this.transport);
      const toolsResult = await this.mcp.listTools();

      this.tools = toolsResult.tools.map((tool) => {
        console.log("toolServer toolServer toolServer");
        console.log(tool.inputSchema);
        return {
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
          },
        } as any;
      });

      console.log(
        "Connected to server with tools:",
        this.tools.map((t: any) => t.function?.name ?? t.name)
      );
    } catch (error) {
      console.error("Failed to connect to MCP server", error);
      throw error;
    }
  }

  async processQuery(messages: MessageParam[]) {
    while(true){
        
        const completion = await client.chat.completions.create({
            model: AZURE_MODEL,
            messages: messages as any,
            max_tokens: 1000,
            tools: this.tools as any,
          });
      
          const assistantMsg: any = completion.choices?.[0]?.message;
          if (!assistantMsg) return "";
      
          // Append assistant message including tool_calls (required prior to any tool messages)
          messages.push({
            role: "assistant",
            content: assistantMsg.content ?? "",
            tool_calls: assistantMsg.tool_calls,
          } as any);
      
          // Handle tool calls if any; if none, we are done
          const toolCalls = (assistantMsg.tool_calls ?? []) as any[];
          if (toolCalls.length === 0) {
            return messages;
          }

          for (const toolCall of toolCalls) {
            const toolName = toolCall.function?.name;
            const argsStr = toolCall.function?.arguments ?? "{}";
            let argsObj: Record<string, unknown> = {};
            try {
              argsObj = JSON.parse(argsStr || "{}");
            } catch {
              argsObj = {};
            }

            try {
              const result = await this.mcp.callTool({
                name: toolName,
                arguments: argsObj,
              });

              const contentString =
                typeof (result as any).content === "string"
                  ? (result as any).content
                  : JSON.stringify((result as any).content);

              messages.push({
                role: "tool",
                tool_call_id: (toolCall as any).id,
                content: contentString,
              } as any);
            } catch (error) {
              const errorObject =
                error instanceof Error
                  ? { name: error.name, message: error.message, stack: error.stack }
                  : { message: String(error) };
              const errorPayload = {
                ok: false,
                toolName,
                args: argsObj,
                error: errorObject,
                timestamp: new Date().toISOString(),
              };
            //   工具失败的时候，发送JSON字符串作为tool消息。字段包含ok:false,toolName,args,error,便于模型基于错误日志总结分析。让模型能够继续推理调用的工具。以及自进化。将错误信息等存储在memory中。这样子可以自进化。
              messages.push({
                role: "tool",
                tool_call_id: (toolCall as any).id,
                content: JSON.stringify(errorPayload),
              } as any);
            }
          }
    }
    // First turn: get complete tool_calls (non-streaming)
   
  }

  async chatLoop() {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      console.log("Type 'exit' to quit");

      while (true) {
        const message = await rl.question("\nQuery: ");
        this.history.push({ role: "user", content: message });
        if (message.toLowerCase() === "exit") {
          break;
        }

        const response = await this.processQuery(this.history);
        console.log("\nResponse:", response);
      }
    } catch (error) {
      console.error("Error in chat loop", error);
    } finally {
      rl.close();
    }
  }

  async cleanup() {
    await this.mcp.close();
  }
}

async function main() {
  if (process.argv.length < 3) {
    console.log("Usage: node index.js <mcp-server-script>");
    return;
  }

  console.log("999999900000-----");

  const mcpClient = new MCPClient();
  try {
    await mcpClient.connectToServer(process.argv[2]);
    await mcpClient.chatLoop();
  } catch (error) {
    console.error("Fatal error", error);
    process.exit(1);
  } finally {
    await mcpClient.cleanup();
    process.exit(0);
  }
}

main();
