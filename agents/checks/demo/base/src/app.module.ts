import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FraudClient } from './fraud/fraud.client.ts';
import { Order } from './orders/order.entity.ts';
import { BundlesController } from './orders/bundles.controller.ts';
import { OrderRetryConsumer, OrdersController } from './orders/orders.controller.ts';
import { OrdersService } from './orders/orders.service.ts';

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', url: process.env.DATABASE_URL, entities: [Order] }),
    TypeOrmModule.forFeature([Order]),
    HttpModule,
    EventEmitterModule.forRoot(),
  ],
  controllers: [OrdersController, OrderRetryConsumer, BundlesController],
  providers: [OrdersService, FraudClient],
})
export class AppModule {}
