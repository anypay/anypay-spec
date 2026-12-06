def updated(bus, data):
    bus.publish("com.anypayx.price.updated.v1", data)
    emit(type="com.anypayx.payment.confirming.v1", data=data)
