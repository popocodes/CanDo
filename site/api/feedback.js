export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { email, message, name, from } = req.body || {};
    const senderEmail = email || from || 'Not provided';

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'CanDo Feedback <onboarding@resend.dev>',
        to: ['official.candoapp@gmail.com'],
        reply_to: senderEmail !== 'Not provided' ? senderEmail : undefined,
        subject: 'New CanDo! Feedback',
        text: `From: ${senderEmail}${name ? ` (${name})` : ''}\n\nMessage:\n${message || ''}`,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      return res.status(500).json({ error: err });
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
