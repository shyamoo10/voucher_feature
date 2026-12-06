import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Badge, Button, EmptyState, Field, Input, Modal, Notice } from './ui';

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Modal open={open} title="Bulk generate" onClose={() => setOpen(false)}>
        <Input aria-label="Prefix" />
      </Modal>
    </>
  );
}

describe('ui primitives', () => {
  it('renders badges and notices with accessible roles', () => {
    render(
      <>
        <Badge tone="green">ACTIVE</Badge>
        <Notice tone="error">Something broke</Notice>
        <EmptyState title="Nothing here" description="Add a voucher first." />
      </>,
    );

    expect(screen.getByText('ACTIVE')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Something broke');
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });

  it('wires label, input and error message together', () => {
    render(
      <Field label="Name" htmlFor="name-field" error="Name is required">
        <Input id="name-field" />
      </Field>,
    );

    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Name is required');
  });

  it('disables the button while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Saving
      </Button>,
    );
    const button = screen.getByRole('button', { name: /saving/i });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('closes the modal with Escape', async () => {
    render(<ModalHarness />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
