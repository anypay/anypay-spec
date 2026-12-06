export async function run(bus: Bus, type: string) {
  await bus.emit("com.anypayx.invoice.exploded.v1", {});
  await bus.emit("com.anypayx.payment.failed.v1", {});
  await bus.emit(type, {});
}
