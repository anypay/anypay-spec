pub fn confirmed(bus: &Bus, data: &PaymentConfirmed) {
    bus.emit("com.anypayx.payment.confirmed.v1", data);
}
