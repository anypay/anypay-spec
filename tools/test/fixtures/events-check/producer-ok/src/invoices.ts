export async function created(bus: Bus, data: InvoiceCreated) {
  await bus.emit<InvoiceCreated>("com.anypayx.invoice.created.v1", data);
  await publish('com.anypayx.invoice.cancelled.v1', data);
}
