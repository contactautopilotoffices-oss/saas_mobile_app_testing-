import { NextRequest, NextResponse } from 'next/server';
import { MAX_ATTACHMENT_BYTES, TaskAttachmentService } from '@/lib/task-manager/TaskAttachmentService';
import { fail, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/attachments — files on a task (private bucket "task-attachments").
 *   GET    ?taskId=…  or  ?requestId=…          the files, each with a download link valid for 10 minutes
 *   POST   multipart: file + taskId (repeat taskId for several tasks)  or  file + requestId
 *   DELETE ?id=…                                 remove a file (whoever attached it, or a superuser)
 * The service checks that the bearer user may see each task / request, the real file type (from its bytes), 10 MB and
 * 20 files per task — exactly as web.
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const requestId = request.nextUrl.searchParams.get('requestId');
        const attachments = requestId
            ? await TaskAttachmentService.listForRequest(auth.userId, requestId)
            : await TaskAttachmentService.list(auth.userId, request.nextUrl.searchParams.get('taskId') || undefined);
        return NextResponse.json({ success: true, attachments });
    } catch (err) {
        return fail(err, 'TaskAttachmentsAPI');
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        // Refuse an oversized upload before reading it (the form adds a little on top of the file itself)
        const declared = Number(request.headers.get('content-length') || 0);
        if (declared > MAX_ATTACHMENT_BYTES + 64 * 1024) return NextResponse.json({ success: false, error: 'Choose a file up to 10 MB.' }, { status: 413 });
        const form = await request.formData().catch(() => null);
        const file = form?.get('file');
        if (!(file instanceof File) || !file.size || file.size > MAX_ATTACHMENT_BYTES) {
            return NextResponse.json({ success: false, error: 'Choose a file up to 10 MB.' }, { status: 400 });
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const requestId = form?.get('requestId');
        if (typeof requestId === 'string' && requestId) {
            const result = await TaskAttachmentService.uploadToRequest(auth.userId, { requestId, fileName: file.name, bytes });
            return NextResponse.json({ success: true, ...result });
        }
        const taskIds = (form?.getAll('taskId') || []).filter((x): x is string => typeof x === 'string');
        const result = await TaskAttachmentService.upload(auth.userId, { taskIds, fileName: file.name, bytes });
        return NextResponse.json({ success: true, ...result });
    } catch (err) {
        return fail(err, 'TaskAttachmentsAPI');
    }
}

export async function DELETE(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const result = await TaskAttachmentService.remove(auth.userId, request.nextUrl.searchParams.get('id') || undefined);
        return NextResponse.json({ success: true, ...result });
    } catch (err) {
        return fail(err, 'TaskAttachmentsAPI');
    }
}
