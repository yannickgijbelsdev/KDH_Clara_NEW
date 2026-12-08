/* eslint-disable */
import { motion } from 'framer-motion';
import { FileCheck, Mail, Receipt } from 'lucide-react';
import { Button } from './ui/button';

const CHECKLIST = [
  {
    icon: Receipt,
    title: 'Paid invoices',
    desc: 'Check that all invoices for your license have been correctly paid.',
  },
  {
    icon: FileCheck,
    title: 'Quotes',
    desc: 'Did you receive a quote? Make sure it has been signed and returned.',
  },
  {
    icon: Mail,
    title: 'Emails from Clara Support',
    desc: 'Check your inbox (and spam) for activation instructions you may have received.',
  },
];

export default function LicenseBlockedOverlay({ siteName }) {
  return (
    <div className="flex items-center justify-center min-h-[70vh] p-4">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-lg"
        data-testid="license-blocked-overlay"
      >
        {/* Card */}
        <div className="bg-white rounded-3xl shadow-[0_8px_40px_rgba(0,0,0,0.08)] border border-zinc-200/60 overflow-hidden">
          {/* Header accent */}
          <div className="h-1.5 bg-gradient-to-r from-amber-400 via-[#7380b6] to-[#7380b6]" />

          <div className="p-6 sm:p-8 space-y-6">
            {/* Icon + Title */}
            <div className="flex flex-col items-center text-center space-y-3">
              <div>
                <h2 className="text-lg font-bold text-zinc-900" data-testid="license-blocked-title">
                  No active license
                </h2>
                <p className="text-sm text-zinc-500 mt-1 max-w-sm">
                  This site does not currently have an active license. Menu items are therefore unavailable.
                </p>
              </div>
            </div>

            {/* Checklist */}
            <div className="space-y-3">
              <p className="text-xs font-semibold text-zinc-400">
                Things to check
              </p>
              {CHECKLIST.map((item, i) => {
                const Icon = item.icon;
                return (
                  <motion.div
                    key={i}
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.15 + i * 0.08, duration: 0.35 }}
                    className="flex items-start gap-3 p-3 rounded-xl bg-zinc-50 border border-zinc-100"
                    data-testid={`license-check-item-${i}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-800">{item.title}</p>
                      <p className="text-xs text-zinc-500 mt-0.5">{item.desc}</p>
                    </div>
                  </motion.div>
                );
              })}
            </div>

          </div>
        </div>
      </motion.div>
    </div>
  );
}
