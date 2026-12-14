# Connect Figlink MCP to Notion AI

Use this guide for the Notion-side connection flow when your Notion account supports custom remote MCP servers. Client availability and setup controls vary; their current behavior has not been verified in every account. For local services, tunnelling and authentication, follow [Web MCP setup](../../README.md#web-mcp) first. This guide does not start Figlink or ngrok.

## Check for an existing connection

Use an existing ready Figlink MCP connection. If several exist, prefer one marked ready and confirm it targets the intended installation. Reconnect an existing connection only when the user requests it.

For a new connection, obtain the current HTTPS endpoint and MCP authentication value from your own running installation. Do not reuse somebody else's tunnel URL or token.

## Add the connection

1. Open Notion AI's MCP/custom-connection setup and the add-server control.
2. Enter **Figlink MCP** as the connection name and your current HTTPS server URL.
3. Configure the MCP authentication method supported by the client. See [Web MCP setup](../../README.md#web-mcp) for Figlink's accepted methods. A token in the URL makes the whole URL a credential.
4. For the ngrok browser-warning recipe, always attempt to add this custom header during setup:

   ```text
   ngrok-skip-browser-warning: true
   ```

   If the header field accepts JSON, use:

   ```json
   {
     "ngrok-skip-browser-warning": "true"
   }
   ```

5. Have the user review and confirm the name, endpoint, authentication and custom header in the save/confirmation modal.
6. Run the connection test, confirm Figlink tools appear, then make a read-only connection check against a disposable Figma file.

When an assistant can help with setup, it should surface the add, review, confirmation and test controls; the human completes required fields and approvals. Do not claim that the connection is ready until its test succeeds and tools are available. If the client cannot set a required header or authentication method, report that limitation instead of claiming success. The ngrok warning header does not replace MCP authentication.

## Call tools through a Notion wrapper

Prefer consolidated calls for safely grouped work. Batch only related, compatible actions that remain reviewable in one approval. Keep unrelated, risky or order-dependent actions separate.

Some wrappers reject empty `toolArguments` even when a tool has no required inputs. Read the tool schema first and send the smallest valid object. Prefer a supported optional field. Use the following compatibility shape only if the tool accepts the extra field:

```json
{
  "toolName": "example_tool_name",
  "toolArguments": {
    "_dummy": true
  }
}
```

This is a wrapper example, not a real Figlink tool call. If `_dummy` is rejected, use a schema-valid supported value; never invent required inputs. Use `{}` only when the wrapper accepts it. If the wrapper requires non-empty arguments and the tool allows none, report the incompatibility.

## Complete the setup

The user has confirmed the connection, required headers and authentication are configured, the connection test passes, and Figlink tools appear in Notion AI. Keep the endpoint and credentials private, update them when they change, and close the tunnel after use.

This adapts an earlier Notion/ngrok setup recipe. Its original installation-specific endpoint is intentionally excluded. Notion's current modal flow and wrapper compatibility were not re-tested during the documentation move.
