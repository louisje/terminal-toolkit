import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ExecutionNotificationPublisher, EXECUTION_NOTIFICATION_METHOD } from "./executionNotifications.js";

// Explicit local adapter. The caller owns the physical server connection and
// supplies trusted bindings to ExecutionManager; tool arguments cannot enable it.
export function attachLocalExecutionNotifications(server: Server, generation: number): ExecutionNotificationPublisher {
  const publisher = new ExecutionNotificationPublisher(generation, notice =>
    server.notification({ method: EXECUTION_NOTIFICATION_METHOD, params: { ...notice } }));
  const previous = server.onclose;
  server.onclose = () => {
    publisher.close();
    previous?.();
  };
  return publisher;
}
