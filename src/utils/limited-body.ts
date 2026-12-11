export async function readLimitedBody(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Buffer> {
  const reader = body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) {
        await reader.cancel().catch(() => undefined);
        throw Object.assign(new Error('Limite de tamanho do corpo HTTP excedido'), { statusCode: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
}
