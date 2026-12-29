import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FraudClient } from '../fraud/fraud.client.ts';
import { Order, type PlaceOrderDto } from './order.entity.ts';

/** Places orders. Owns the orders table. */
@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly fraud: FraudClient,
  ) {}

  async place(dto: PlaceOrderDto): Promise<Order> {
    if (!dto.customerId) {
      throw new BadRequestException('an order needs a customer');
    }
    if (dto.product !== 'GIFT_CARD') {
      await this.fraud.check(dto);
    }
    return this.orders.save({ customerId: dto.customerId, product: dto.product, amount: dto.amount });
  }

  /** Places an order that failed earlier. */
  async placeAgain(dto: PlaceOrderDto): Promise<Order> {
    return this.place(dto);
  }

  /** Checks a bundle as a whole, once its orders are placed. */
  async checkBundle(customerId: string, amount: number): Promise<void> {
    await this.fraud.check({ customerId, product: 'BUNDLE', amount });
  }
}
