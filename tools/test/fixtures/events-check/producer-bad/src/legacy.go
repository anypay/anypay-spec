package legacy

func send(bus Bus) {
	bus.Publish("com.anypayx.invoice.paid.v9", nil)
}
