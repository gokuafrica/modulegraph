import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import type { PlaceOrderDto } from '../orders/order.entity.ts';

/** Asks the fraud service whether an order looks fraudulent. */
@Injectable()
export class FraudClient {
  constructor(private readonly http: HttpService) {}

  async check(dto: PlaceOrderDto): Promise<void> {
    await firstValueFrom(this.http.post('https://fraud-service.example/v1/checks', { customerId: dto.customerId, product: dto.product, amount: dto.amount }));
  }
}
