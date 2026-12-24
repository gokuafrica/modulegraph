import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export interface PlaceOrderDto {
  customerId: string;
  product: string; // e.g. 'BOOK' or 'GIFT_CARD'
  amount: number;
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  customerId: string;

  @Column()
  product: string;

  @Column('numeric')
  amount: number;
}
