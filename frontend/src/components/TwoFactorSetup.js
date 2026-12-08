/* eslint-disable */
import { useState, useEffect } from 'react';
import axios from 'axios';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import { toast } from 'sonner';
import { Shield, ShieldCheck, Check, Loader2 } from 'lucide-react';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TwoFactorSetup = ({ user, onUpdate }) => {
  const [status, setStatus] = useState({ enabled: false, backup_codes_remaining: 0 });
  const [loading, setLoading] = useState(true);
  const [setupDialogOpen, setSetupDialogOpen] = useState(false);
  const [disableDialogOpen, setDisableDialogOpen] = useState(false);
  const [backupCodesDialogOpen, setBackupCodesDialogOpen] = useState(false);
  
  // Setup state
  const [setupData, setSetupData] = useState(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [setupStep, setSetupStep] = useState(1); // 1: QR, 2: Verify, 3: Backup codes
  
  // Disable state
  const [disableCode, setDisableCode] = useState('');
  const [disabling, setDisabling] = useState(false);
  
  // Backup codes state
  const [backupCodes, setBackupCodes] = useState([]);
  const [regenerateCode, setRegenerateCode] = useState('');
  const [regenerating, setRegenerating] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState(null);

  useEffect(() => {
    fetchStatus();
  }, []);

  const fetchStatus = async () => {
    try {
      const response = await axios.get(`${API}/auth/2fa/status`);
      setStatus(response.data);
    } catch (error) {
      console.error('Failed to fetch 2FA status:', error);
    } finally {
      setLoading(false);
    }
  };

  const startSetup = async () => {
    try {
      const response = await axios.post(`${API}/auth/2fa/setup`);
      setSetupData(response.data);
      setBackupCodes(response.data.backup_codes);
      setSetupStep(1);
      setSetupDialogOpen(true);
    } catch (error) {
      toast.error('Could not start 2FA setup');
    }
  };

  const verifySetup = async () => {
    setVerifying(true);
    try {
      await axios.post(`${API}/auth/2fa/verify-setup`, { code: verifyCode });
      setSetupStep(3); // Show backup codes
      toast.success('2FA is now active!');
      fetchStatus();
      if (onUpdate) onUpdate();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Invalid code');
    } finally {
      setVerifying(false);
    }
  };

  const disable2FA = async () => {
    setDisabling(true);
    try {
      await axios.post(`${API}/auth/2fa/disable`, { code: disableCode });
      toast.success('2FA has been disabled');
      setDisableDialogOpen(false);
      setDisableCode('');
      fetchStatus();
      if (onUpdate) onUpdate();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Invalid code');
    } finally {
      setDisabling(false);
    }
  };

  const regenerateBackupCodes = async () => {
    setRegenerating(true);
    try {
      const response = await axios.post(`${API}/auth/2fa/regenerate-backup-codes`, { code: regenerateCode });
      setBackupCodes(response.data.backup_codes);
      setRegenerateCode('');
      toast.success('New backup codes generated');
      fetchStatus();
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Invalid code');
    } finally {
      setRegenerating(false);
    }
  };

  const copyCode = (code, index) => {
    navigator.clipboard.writeText(code);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const copyAllCodes = () => {
    navigator.clipboard.writeText(backupCodes.join('\n'));
    toast.success('All codes copied');
  };

  const downloadCodes = () => {
    const text = `Clara Global Protect - 2FA Backup Codes\n${'='.repeat(40)}\n\nGenerated: ${new Date().toLocaleString('en-GB')}\n\n${backupCodes.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nKeep these codes safe. Each code can only be used once.`;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Backup codes downloaded');
  };

  const [emailing, setEmailing] = useState(false);
  const emailCodes = async () => {
    setEmailing(true);
    try {
      await axios.post(`${API}/auth/2fa/email-backup-codes`, { codes: backupCodes });
      toast.success('Backup codes sent to your email');
    } catch (error) {
      const detail = error.response?.data?.detail;
      if (detail === 'Email service is not configured') {
        toast.error('Email service is not configured. Ask your administrator.');
      } else {
        toast.error(detail || 'Failed to send email');
      }
    } finally {
      setEmailing(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${status.enabled ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
          {status.enabled ? <ShieldCheck className="w-5 h-5" /> : <Shield className="w-5 h-5" />}
        </div>
        <div className="flex-1 min-w-[180px]">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium text-zinc-900">Two-factor authentication</h3>
            <span className={`text-[11px] px-2 py-0.5 rounded-full border ${status.enabled ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
              {status.enabled ? 'On' : 'Off'}
            </span>
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            {status.enabled
              ? `${status.backup_codes_remaining} backup code${status.backup_codes_remaining === 1 ? '' : 's'} left`
              : 'A code from your phone on top of your password'}
          </p>
        </div>
        <div className="flex gap-2">
          {status.enabled ? (
            <>
              <button
                type="button"
                onClick={() => setBackupCodesDialogOpen(true)}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-full border border-zinc-200 text-sm text-zinc-700 hover:bg-zinc-50"
              >
                Backup codes
              </button>
              <button
                type="button"
                onClick={() => setDisableDialogOpen(true)}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
              >
                Turn off
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={startSetup}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium"
              data-testid="setup-2fa-btn"
            >
              Set up
            </button>
          )}
        </div>
      </div>

      {!status.enabled && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-start gap-3">
          <p className="text-sm text-amber-800">
            Strongly recommended. It takes a minute with Google Authenticator, Authy or 1Password.
          </p>
        </div>
      )}

      {/* Setup Dialog */}
      <Dialog open={setupDialogOpen} onOpenChange={setSetupDialogOpen}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Setup 2FA
            </DialogTitle>
            <DialogDescription>
              {setupStep === 1 && 'Scan the QR code with your authenticator app'}
              {setupStep === 2 && 'Enter the code from your authenticator app'}
              {setupStep === 3 && 'Save these backup codes in a safe place'}
            </DialogDescription>
          </DialogHeader>

          {setupStep === 1 && setupData && (
            <div className="space-y-4">
              <div className="bg-white p-4 rounded-lg mx-auto w-fit">
                <img 
                  src={`data:image/png;base64,${setupData.qr_code}`} 
                  alt="2FA QR Code"
                  className="w-48 h-48"
                />
              </div>
              <p className="text-sm text-zinc-400 text-center">
                Use Google Authenticator, Authy, or another TOTP app
              </p>
              <div className="bg-zinc-100 rounded-lg p-3">
                <p className="text-xs text-zinc-500 mb-1">Or enter this code manually:</p>
                <code className="text-sm text-zinc-900 font-mono break-all">{setupData.secret}</code>
              </div>
              <Button onClick={() => setSetupStep(2)} className="w-full">
                Next
              </Button>
            </div>
          )}

          {setupStep === 2 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Verification code</Label>
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="text-center text-2xl tracking-[0.5em] font-mono"
                  autoFocus
                />
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setSetupStep(1)} className="flex-1">
                  Back
                </Button>
                <Button 
                  onClick={verifySetup} 
                  disabled={verifyCode.length !== 6 || verifying}
                  className="flex-1"
                >
                  {verifying ? 'Verifying...' : 'Verify'}
                </Button>
              </div>
            </div>
          )}

          {setupStep === 3 && (
            <div className="space-y-4">
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                <p className="text-amber-700 text-sm flex items-center gap-2">
                  Store these codes safely! You can use them if you lose access to your authenticator.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {backupCodes.map((code, i) => (
                  <button
                    key={i}
                    onClick={() => copyCode(code, i)}
                    className="bg-zinc-100 hover:bg-zinc-200 rounded px-3 py-2 font-mono text-sm text-zinc-900 flex items-center justify-between transition-colors"
                    data-testid={`backup-code-${i}`}
                  >
                    {code}
                    {copiedIndex === i ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      null
                    )}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Button variant="outline" onClick={copyAllCodes} className="gap-2" data-testid="copy-all-codes-btn">
                  Copy
                </Button>
                <Button variant="outline" onClick={downloadCodes} className="gap-2" data-testid="download-codes-btn">
                  Download
                </Button>
                <Button variant="outline" onClick={emailCodes} disabled={emailing} className="gap-2" data-testid="email-codes-btn">
                  {emailing ? '...' : 'Email'}
                </Button>
              </div>
              <Button onClick={() => {
                setSetupDialogOpen(false);
                setSetupStep(1);
                setVerifyCode('');
                setSetupData(null);
              }} className="w-full" data-testid="2fa-setup-done-btn">
                Done
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Disable Dialog */}
      <Dialog open={disableDialogOpen} onOpenChange={setDisableDialogOpen}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[#7380b6]">
              Turn off 2FA
            </DialogTitle>
            <DialogDescription>
              Enter your current authenticator code to disable 2FA.
              This makes your account less secure.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Authenticator code</Label>
              <Input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="text-center text-2xl tracking-[0.5em] font-mono"
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => {
                setDisableDialogOpen(false);
                setDisableCode('');
              }} className="flex-1">
                Cancel
              </Button>
              <Button 
                onClick={disable2FA}
                disabled={disableCode.length !== 6 || disabling}
                className="flex-1 bg-[#7380b6] hover:bg-[#5f6ca3]"
              >
                {disabling ? 'Disabling...' : 'Disable'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Backup Codes Dialog */}
      <Dialog open={backupCodesDialogOpen} onOpenChange={setBackupCodesDialogOpen}>
        <DialogContent className="bg-white border-zinc-200 max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Backup codes
            </DialogTitle>
            <DialogDescription>
              You have {status.backup_codes_remaining} backup codes remaining.
              Generate new codes if you're running low.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {status.backup_codes_remaining <= 3 && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                <p className="text-amber-700 text-sm flex items-center gap-2">
                  You're running low on backup codes!
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label>Authenticator code to generate new codes</Label>
              <Input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={regenerateCode}
                onChange={(e) => setRegenerateCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="text-center text-2xl tracking-[0.5em] font-mono"
              />
            </div>

            <Button 
              onClick={regenerateBackupCodes}
              disabled={regenerateCode.length !== 6 || regenerating}
              className="w-full"
            >
              {regenerating ? 'Generating...' : 'Generate new codes'}
            </Button>

            {backupCodes.length > 0 && (
              <>
                <div className="border-t border-zinc-200 pt-4">
                  <p className="text-sm text-zinc-400 mb-2">Your new backup codes:</p>
                  <div className="grid grid-cols-2 gap-2">
                    {backupCodes.map((code, i) => (
                      <button
                        key={i}
                        onClick={() => copyCode(code, i)}
                        className="bg-zinc-100 hover:bg-zinc-200 rounded px-3 py-2 font-mono text-sm text-zinc-900 flex items-center justify-between transition-colors"
                      >
                        {code}
                        {copiedIndex === i ? (
                          <Check className="w-4 h-4 text-emerald-500" />
                        ) : (
                          null
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2">
                    <Button variant="outline" onClick={copyAllCodes} className="gap-2">
                      Copy
                    </Button>
                    <Button variant="outline" onClick={downloadCodes} className="gap-2">
                      Download
                    </Button>
                    <Button variant="outline" onClick={emailCodes} disabled={emailing} className="gap-2">
                      {emailing ? '...' : 'Email'}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default TwoFactorSetup;
