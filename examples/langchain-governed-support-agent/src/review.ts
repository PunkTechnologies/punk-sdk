export interface PendingAction {
  name: string;
  args: Record<string, unknown>;
}

export type ReviewDecision =
  | { type: "approve" }
  | {
      type: "edit";
      editedAction: PendingAction;
    }
  | { type: "reject"; message: string };

export const DEFAULT_REJECTION_MESSAGE =
  "Do not execute this action. Return the proposed resolution as a draft only.";

export function approveAction(): ReviewDecision {
  return { type: "approve" };
}

export function editReplyAction(
  action: PendingAction,
  replacementBody: string,
): ReviewDecision {
  const body = replacementBody.trim();

  if (!body) {
    throw new Error("An edited reply body cannot be empty");
  }

  return {
    type: "edit",
    editedAction: {
      name: action.name,
      args: {
        ...action.args,
        body,
      },
    },
  };
}

export function rejectAction(reason?: string): ReviewDecision {
  return {
    type: "reject",
    message: reason?.trim() || DEFAULT_REJECTION_MESSAGE,
  };
}
