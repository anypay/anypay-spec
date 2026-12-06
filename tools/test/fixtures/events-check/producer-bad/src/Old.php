<?php
function send($bus) {
    $bus->publish("com.anypayx.invoice.paid.v1", []);
}
