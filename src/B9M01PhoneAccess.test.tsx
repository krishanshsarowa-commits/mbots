import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PhoneAccessView } from './components/PhoneAccessView';
import {
  resetBrowserMobileGateway,
  seedBrowserDeniedActivity,
  seedBrowserPairedPhone,
} from './lib/browserMobileGateway';
import { useMobileGatewayStore } from './stores/mobileGatewayStore';
import { useToastStore } from './stores/toastStore';

describe('Bucket B9 M.01 — Phone Access desktop view', () => {
  beforeEach(() => {
    resetBrowserMobileGateway();
    useMobileGatewayStore.getState().reset();
    useToastStore.setState({ toasts: [] });
  });

  it('starts OFF by default, generates scannable QR + 8-char code, and lets owner cancel it', async () => {
    render(<PhoneAccessView />);

    await waitFor(() => {
      expect(screen.getByText('Off by default')).toBeInTheDocument();
    });
    expect(screen.getByText('A4F8-29C1-7B03-E6D2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Generate QR & Code/i }));

    await waitFor(() => {
      expect(screen.getByTestId('mobile-pairing-code')).toBeInTheDocument();
    });
    const codeText = screen.getByTestId('mobile-pairing-code').textContent ?? '';
    expect(codeText).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(screen.getByRole('img', { name: /Phone pairing QR code/i })).toBeInTheDocument();
    expect(screen.getByText(/Listening · Port 48164/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cancel code/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('mobile-pairing-code')).not.toBeInTheDocument();
    });
  });

  it('shows paired phones, supports 2-step revocation, and filters the phone activity log', async () => {
    seedBrowserPairedPhone({
      phoneId: 'phone-pixel-9',
      displayName: 'Pixel 9 Pro',
      platform: 'android',
      lastRouteKind: 'lan',
      online: true,
    });
    seedBrowserDeniedActivity('Rejected invalid phone pairing code.');

    render(<PhoneAccessView />);

    await waitFor(() => {
      expect(screen.getAllByText('Pixel 9 Pro').length).toBeGreaterThanOrEqual(1);
    });

    // Turn on so seeded phone shows Online now
    fireEvent.click(screen.getByRole('button', { name: /Turn On/i }));
    await waitFor(() => {
      expect(screen.getByText('Online now')).toBeInTheDocument();
    });

    // Two-step revoke flow
    fireEvent.click(screen.getByRole('button', { name: /Revoke Access/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Revoke/i }));

    await waitFor(() => {
      expect(screen.getByText('Revoked')).toBeInTheDocument();
    });
    expect(screen.queryByText('Online now')).not.toBeInTheDocument();

    // Filter activity log to Denied & Revoked
    fireEvent.click(screen.getByRole('button', { name: /Denied & Revoked/i }));
    await waitFor(() => {
      expect(screen.getByText(/Rejected invalid phone pairing code/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Revoked by owner from desktop/i).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('keeps E2EE Relay off by default until a self-hosted Relay URL is saved, then enables QR pairing', async () => {
    render(<PhoneAccessView />);

    await waitFor(() => {
      expect(screen.getByText('Off by default')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /E2EE Relay/i }));

    await waitFor(() => {
      const genBtn = screen.getByRole('button', { name: /Generate QR & Code/i });
      expect(genBtn).toBeDisabled();
    });

    const relayInput = screen.getByTestId('relay-url-input');
    fireEvent.change(relayInput, { target: { value: 'https://relay.mbots.example' } });
    fireEvent.click(screen.getByTestId('save-relay-url'));

    await waitFor(() => {
      const genBtn = screen.getByRole('button', { name: /Generate QR & Code/i });
      expect(genBtn).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate QR & Code/i }));
    await waitFor(() => {
      expect(screen.getByTestId('mobile-pairing-code')).toBeInTheDocument();
    });
    expect(
      screen.getByText(/wss:\/\/relay\.mbots\.example\/ws\/mobile\?host=/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('clear-relay-url'));
    await waitFor(() => {
      const genBtn = screen.getByRole('button', { name: /Generate New Code/i });
      expect(genBtn).toBeDisabled();
    });
  });
});
