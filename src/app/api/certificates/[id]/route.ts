import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { apiErrorResponse } from '@/lib/security/apiErrors';

/**
 * Public read-only endpoint to verify an issued Episteme AI completion certificate.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const certId = id.trim().toUpperCase();
    if (!certId || certId.length > 64) {
      return NextResponse.json({ error: 'Invalid certificate ID' }, { status: 400 });
    }

    const db = await getDb();
    const cert = await db.get<{
      certificate_id: string;
      goal: string;
      learner_title: string;
      verification_hash: string;
      issued_at: string;
    }>(
      `SELECT certificate_id, goal, learner_title, verification_hash, issued_at
       FROM certificates
       WHERE certificate_id = ?`,
      certId
    );

    if (!cert) {
      return NextResponse.json(
        { verified: false, error: 'Certificate not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      verified: true,
      certificate: cert,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to verify certificate', 500);
  }
}
