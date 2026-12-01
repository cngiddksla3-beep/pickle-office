export function isInstruction(message, uid, since) {
  return message?.senderId === uid &&
    message.sender !== "채티" &&
    message.chattyReply !== true &&
    message.status === "pending" &&
    Number.isFinite(message.createdAt) && message.createdAt >= since &&
    (message.target === "채티" || (Array.isArray(message.mentions) && message.mentions.includes("채티"))) &&
    typeof message.text === "string" && message.text.trim().length > 0 &&
    message.text.length <= 5000 &&
    Object.keys(message.attachments || {}).length === 0;
}

export function completeInstruction(messages, id, original, replyId, reply) {
  const current = messages?.[id];
  if (!current || messages[replyId] || current.status !== "pending" ||
      current.senderId !== original.senderId || current.createdAt !== original.createdAt ||
      current.text !== original.text || current.target !== original.target ||
      current.editedAt !== original.editedAt ||
      JSON.stringify(current.mentions) !== JSON.stringify(original.mentions) ||
      Object.keys(current.attachments || {}).length) return undefined;

  return {
    ...messages,
    [id]: {
      ...current,
      status: "answered",
      statusUpdatedAt: reply.createdAtISO,
      answeredAt: reply.createdAtISO
    },
    [replyId]: reply
  };
}
