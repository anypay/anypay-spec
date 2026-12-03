package invoices

func paid(ctx Context, bus Bus, data InvoicePaid) error {
	return bus.Publish(ctx, "com.anypayx.invoice.paid.v1", data)
}
