import type { PendingAction } from "./review.js";

function contentToText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (
          typeof block === "object" &&
          block !== null &&
          "text" in block &&
          typeof block.text === "string"
        ) {
          return block.text;
        }

        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return content === undefined ? "" : JSON.stringify(content);
}

function objectValue(value: unknown, key: string): unknown {
  if (
    typeof value === "object" &&
    value !== null &&
    key in value
  ) {
    return value[key as keyof typeof value];
  }

  return undefined;
}

export function finalMessageText(result: unknown): string {
  if (
    typeof result !== "object" ||
    result === null ||
    !("messages" in result) ||
    !Array.isArray(result.messages)
  ) {
    return "";
  }

  const lastMessage = result.messages.at(-1);

  if (
    typeof lastMessage !== "object" ||
    lastMessage === null ||
    !("content" in lastMessage)
  ) {
    return "";
  }

  return contentToText(lastMessage.content);
}

export function pendingInterrupts(result: unknown): unknown[] {
  if (
    typeof result !== "object" ||
    result === null ||
    !("__interrupt__" in result)
  ) {
    return [];
  }

  return Array.isArray(result.__interrupt__)
    ? result.__interrupt__
    : [];
}

export function pendingActions(result: unknown): PendingAction[] {
  const actions: PendingAction[] = [];

  for (const interrupt of pendingInterrupts(result)) {
    const payload =
      objectValue(interrupt, "value") ??
      objectValue(interrupt, "payload") ??
      interrupt;
    const requests =
      objectValue(payload, "actionRequests") ??
      objectValue(payload, "action_requests");

    if (!Array.isArray(requests)) {
      continue;
    }

    for (const request of requests) {
      const name = objectValue(request, "name");
      const args =
        objectValue(request, "arguments") ??
        objectValue(request, "args");

      if (
        typeof name === "string" &&
        typeof args === "object" &&
        args !== null &&
        !Array.isArray(args)
      ) {
        actions.push({
          name,
          args: args as Record<string, unknown>,
        });
      }
    }
  }

  return actions;
}
