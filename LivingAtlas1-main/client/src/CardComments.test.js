import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CardComments from './CardComments';
import { showAppConfirm } from './appDialogs';
import api from './api';

jest.mock('./api', () => ({ get: jest.fn(), post: jest.fn(), delete: jest.fn() }));
jest.mock('./appDialogs', () => ({ showAppConfirm: jest.fn() }));

const message = { id: 8, username: 'River Watch', body: 'How often?', created_at: '2026-12-16T12:00:00Z' };
const firstPage = { comments: [message], can_post: true, can_delete: false, has_more: false };
const path = '/cards/42/comments';
const button = name => screen.getByRole('button', { name });

function Discussion() {
    const [draft, setDraft] = useState('');
    const [posting, setPosting] = useState(false);
    return <CardComments cardId={42} title="Stream temperature" draft={draft} setDraft={setDraft}
        posting={posting} setPosting={setPosting} />;
}

beforeEach(() => jest.resetAllMocks());

test('guests can read and page through plain text with no posting or moderation controls', async () => {
    const older = { ...message, id: 7, body: '<b>Plain text</b>' };
    api.get.mockResolvedValueOnce({ data: { ...firstPage, can_post: false, has_more: true } })
        .mockResolvedValueOnce({ data: { ...firstPage, can_post: false, comments: [older] } });
    render(<Discussion />);
    expect(await screen.findByText('Sign in to leave a comment.')).toBeInTheDocument();
    fireEvent.click(button('Load older comments'));
    expect(await screen.findByText(older.body)).toBeInTheDocument();
    expect(screen.getByText(message.body)).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith(path, expect.objectContaining({ params: { before_id: 8 } }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete comment|Load older/ })).toBeNull();
});

test('posting preserves text on failure, skips automatic retries and clears only on success', async () => {
    api.get.mockResolvedValue({ data: firstPage });
    api.post.mockRejectedValueOnce(new Error('No response'))
        .mockResolvedValueOnce({ data: { ...message, id: 9, body: 'New question' } });
    render(<Discussion />);
    const draft = await screen.findByRole('textbox');
    expect(draft).toHaveAttribute('maxlength', '2000');
    fireEvent.change(draft, { target: { value: '  ' } });
    expect(button('Post comment')).toBeDisabled();
    fireEvent.change(draft, { target: { value: ' New question ' } });
    fireEvent.click(button('Post comment'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Posting could not be confirmed');
    expect(draft).toHaveValue(' New question ');
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Post comment'));
    // While the request is in flight the textarea still contains the same text.
    await waitFor(() => expect(draft).toHaveValue(''));
    expect(api.post).toHaveBeenCalledWith(path, { body: 'New question' }, { skipRetry: true });
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('New question');
    expect(screen.queryByRole('button', { name: /Delete comment/ })).toBeNull();
});

test('only the server-granted moderator sees Delete and deletion needs confirmation and success', async () => {
    api.get.mockResolvedValue({ data: { ...firstPage, can_delete: true } });
    showAppConfirm.mockResolvedValueOnce(false).mockResolvedValue(true);
    api.delete.mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce({});
    render(<Discussion />);
    const remove = await screen.findByRole('button', { name: 'Delete comment by River Watch' });
    fireEvent.click(remove);
    await waitFor(() => expect(showAppConfirm).toHaveBeenCalledTimes(1));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(remove);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete');
    expect(screen.getByText(message.body)).toBeInTheDocument();
    fireEvent.click(remove);
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
    expect(api.delete).toHaveBeenCalledWith(path + '/8', { skipRetry: true });
});

test('a failed first load can be retried without exposing the form', async () => {
    api.get.mockRejectedValueOnce({ response: { status: 404 } }).mockResolvedValueOnce({ data: firstPage });
    render(<Discussion />);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(button('Try again'));
    expect(await screen.findByText(message.body)).toBeInTheDocument();
});
