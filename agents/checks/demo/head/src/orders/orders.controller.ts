import { Body, Controller, Logger, Post } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { Order, type PlaceOrderDto } from './order.entity.ts';
import { OrdersService } from './orders.service.ts';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(@Body() dto: PlaceOrderDto): Promise<Order> {
    return this.orders.place(dto);
  }
}

/** Orders that failed earlier come back on this Kafka topic and are placed again. */
@Controller()
export class OrderRetryConsumer {
  private readonly logger = new Logger(OrderRetryConsumer.name);

  constructor(private readonly orders: OrdersService) {}

  @EventPattern('order-retry')
  async onRetry(@Payload() dto: PlaceOrderDto): Promise<void> {
    try {
      if (dto.amount <= 0) {
        throw new Error('a retried order needs an amount above 0');
      }
      await this.orders.placeAgain(dto);
    } catch (err) {
      this.logger.error(`retrying the order of customer ${dto.customerId} failed`, err);
      throw err;
    }
  }
}
