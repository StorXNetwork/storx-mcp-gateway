"""Official MCP SDK, local stdio only. Exposes precisely one upload tool."""
import os
from mcp.server.fastmcp import FastMCP
from .core import SafeSaveError

def create_server(service):
    server = FastMCP("StorX AI SafeSave")
    @server.tool(description="Save explicitly user-approved generated text to the configured private AI vault. Do not send secrets or existing files. No reading or deleting. Owner must approve each upload in the AI client.")
    def save_generated_text(filename: str, text: str) -> dict:
        try:
            return service.save_text(filename, text)
        except SafeSaveError as error:
            return {"status":"error", "message":str(error)}
        except Exception:
            return {"status":"error", "message":"SafeSave failed. Check local configuration."}
    return server

def run(service):
    if service.settings.mode == "live" and os.environ.get("SAFESAVE_MCP_LIVE") != "YES":
        raise SafeSaveError("Live MCP locked. Verify per-upload consent in the AI client first.")
    create_server(service).run(transport="stdio")
