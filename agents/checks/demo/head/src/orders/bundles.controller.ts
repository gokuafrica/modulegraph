import { Body, Controller, Post } from '@nestjs/common';
import { Order, type PlaceOrderDto } from './order.entity.ts';
import { OrdersService } from './orders.service.ts';

/** A book together with a bookmark, as two orders. */
@Controller('bundles')
export class BundlesController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  async create(@Body() dto: PlaceOrderDto): Promise<Order[]> {
    const book = await this.orders.place(dto);
    const bookmark = await this.orders.place({ customerId: dto.customerId, product: 'BOOKMARK', amount: 2 });
    await this.orders.checkBundle(dto.customerId, dto.amount + 2);
    return [book, bookmark];
  }
}
