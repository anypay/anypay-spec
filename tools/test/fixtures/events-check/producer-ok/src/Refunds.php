<?php
class Refunds {
    public function paid($bus, array $data): void {
        $bus->emit('com.anypayx.refund.paid.v1', $data);
    }
}
