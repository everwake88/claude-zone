/** no document numbers in the chat: the picture itself is kept encrypted, and so is what was read from it */
export const hideNumbers = (s: string) => s.replace(/(?<![\p{L}\p{N}])[A-Z]{0,3}\d[\dA-Z]{5,}(?![\p{L}\p{N}])/gu, '…');
