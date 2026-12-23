import { MessageCircle } from 'lucide-react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { Notice } from '@/components/ui/notice';
import type { DormContact } from '@/lib/contact';

/** CONTACT_BLOCKED: how to reach the dorm and nothing else, least of all why (AC-53). */
export const BlockedNotice = ({ contact }: { contact: DormContact }) => (
  <Notice icon={MessageCircle} title="กรุณาติดต่อหอพัก" isResult>
    <p>หอพักจะช่วยดำเนินการเรื่องนี้ให้โดยตรง</p>
    <ContactButtons {...contact} />
  </Notice>
);
