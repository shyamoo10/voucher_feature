import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import OrderSummary from './OrderSummary';

describe('OrderSummary', () => {
  it('shows totals, free shipping and the applied voucher', () => {
    render(
      <OrderSummary
        itemCount={2}
        subtotal={100000}
        shippingFee={0}
        discountAmount={10000}
        freeShipping
        total={90000}
        appliedVoucher={{ code: 'SAVE10', name: '10% off' }}
      />,
    );

    expect(screen.getByText('Order summary')).toBeInTheDocument();
    expect(screen.getByTestId('order-total')).toHaveTextContent('₹900.00');
    expect(screen.getByText('Free')).toBeInTheDocument();
    expect(screen.getByText('SAVE10')).toBeInTheDocument();
    expect(screen.getByText('−₹100.00')).toBeInTheDocument();
  });

  it('hides the discount row when there is no discount', () => {
    render(
      <OrderSummary
        itemCount={0}
        subtotal={0}
        shippingFee={0}
        discountAmount={0}
        freeShipping={false}
        total={0}
      />,
    );

    expect(screen.queryByText('Voucher discount')).not.toBeInTheDocument();
    expect(screen.getByText('Your cart is empty.')).toBeInTheDocument();
  });

  it('calls onRemoveVoucher from the keyboard-accessible remove button', async () => {
    const onRemoveVoucher = vi.fn();
    render(
      <OrderSummary
        itemCount={1}
        subtotal={50000}
        shippingFee={0}
        discountAmount={5000}
        freeShipping={false}
        total={45000}
        appliedVoucher={{ code: 'SAVE10', name: '10% off' }}
        onRemoveVoucher={onRemoveVoucher}
      />,
    );

    const remove = screen.getByRole('button', { name: 'Remove' });
    remove.focus();
    await userEvent.keyboard('{Enter}');
    expect(onRemoveVoucher).toHaveBeenCalledTimes(1);
  });
});
