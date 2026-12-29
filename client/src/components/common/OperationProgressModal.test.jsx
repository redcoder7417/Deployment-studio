import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OperationProgressModal from './OperationProgressModal';
import { useAppContext } from '../../context/AppContext';

vi.mock('../../context/AppContext', () => ({
  useAppContext: vi.fn(),
}));

describe('OperationProgressModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render when no operations are active', () => {
    useAppContext.mockReturnValue({
      activeOperations: [],
      terminateOperation: vi.fn(),
    });

    const { container } = render(<OperationProgressModal />);
    expect(container.firstChild).toBeNull();
  });

  it('displays active operation progress and triggers terminateOperation when Terminate Process is clicked', async () => {
    const user = userEvent.setup();
    const terminateMock = vi.fn();

    useAppContext.mockReturnValue({
      activeOperations: [
        {
          operationId: 'op-live-1',
          title: 'Step 2: Fetching Fields for Account',
          stage: 'Describing fields on Account via Salesforce API...',
          detail: 'Dev Org',
          cancellable: true,
          startedAtMs: Date.now() - 5000,
          terminating: false,
        },
      ],
      terminateOperation: terminateMock,
    });

    render(<OperationProgressModal />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Step 2: Fetching Fields for Account')).toBeInTheDocument();
    expect(screen.getByText('Describing fields on Account via Salesforce API...')).toBeInTheDocument();
    expect(screen.getByText(/Elapsed: 00:0[45]/i)).toBeInTheDocument();

    const terminateBtn = screen.getByRole('button', { name: /Terminate Process/i });
    await user.click(terminateBtn);

    expect(terminateMock).toHaveBeenCalledWith('op-live-1');
  });
});
