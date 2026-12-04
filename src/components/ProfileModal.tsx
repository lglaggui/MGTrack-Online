import React, { useRef, useState } from 'react';
import { Camera, Feather, KeyRound, Trash2, Upload, X } from 'lucide-react';
import { apiFetch } from '../client/api';
import { useLiteMode } from '../client/liteMode';
import type { User } from '../shared/types';
import { UserAvatar, compressAvatarImage } from './UserAvatar';

interface ProfileModalProps {
  user: User;
  onClose: () => void;
  onUpdated: (updatedUser: User) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ user, onClose, onUpdated }) => {
  const [fullName, setFullName] = useState(user.full_name);
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [avatarPhoto, setAvatarPhoto] = useState<string | null>(user.avatar_photo || null);
  const [changePw, setChangePw] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liteMode, toggleLiteMode] = useLiteMode();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploadingPhoto(true);
    try {
      const compressed = await compressAvatarImage(file);
      setAvatarPhoto(compressed);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to process photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (changePw) {
      if (!currentPassword) {
        setError('Enter your current password to set a new password.');
        return;
      }
      if (newPassword.length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('New password and confirmation do not match.');
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        full_name: fullName.trim(),
        username: username.trim(),
        email: email.trim() || null,
        phone: phone.trim() || null,
        avatar_photo: avatarPhoto,
      };
      if (changePw && newPassword) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }
      const res = await apiFetch<{ ok: boolean; user: User }>('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onUpdated(res.user);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-[#dce5ea] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl my-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-bold text-base text-[#0f172a]">My Profile &amp; Photo</h3>
            <p className="text-xs text-[#5b6e7d]">
              Update your photo, contact details, or account password
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="p-1 text-[#5b6e7d] hover:text-[#0f172a] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-[#fff0ef] border border-[#efc5c1] text-xs font-semibold text-[#dc2626]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Avatar Upload & Preview */}
          <div className="flex items-center gap-4 p-3 rounded-xl bg-[#f8fafb] border border-[#eef3f6]">
            <UserAvatar
              user={{ full_name: fullName || user.full_name, avatar_photo: avatarPhoto }}
              sizeClass="w-16 h-16 text-lg"
            />
            <div className="flex-1 space-y-2">
              <div className="text-xs font-semibold text-[#0f172a]">
                Profile Photo
                <span className="ml-1.5 text-[11px] font-mono font-normal uppercase text-[#5b6e7d]">
                  {user.role.replace('_', ' ')}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#dce5ea] hover:bg-[#f1f5f8] text-xs font-semibold text-[#0f172a] whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#0f766e]" />
                  {uploadingPhoto ? 'Processing…' : 'Upload Photo'}
                </button>
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#dce5ea] hover:bg-[#f1f5f8] text-xs font-semibold text-[#0f172a] whitespace-nowrap cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#075fc5]" />
                  Camera
                </button>
                {avatarPhoto && (
                  <button
                    type="button"
                    onClick={() => setAvatarPhoto(null)}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#efc5c1] text-xs font-semibold text-[#dc2626] whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handlePhotoPick}
                className="hidden"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="user"
                onChange={handlePhotoPick}
                className="hidden"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Username
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@mgmultigas.com"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                Mobile / Contact #
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+63 9XX XXX XXXX"
                className="w-full px-3 py-2 rounded-lg border border-[#dce5ea] text-xs font-mono"
              />
            </div>
          </div>

          <div className="pt-1 border-t border-[#eef3f6]">
            <button
              type="button"
              onClick={() => {
                setChangePw((v) => !v);
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#075fc5] cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {changePw ? 'Cancel Password Change' : 'Change Account Password'}
            </button>

            {changePw && (
              <div className="mt-2.5 space-y-2 p-3 rounded-xl bg-[#f8fafb] border border-[#dce5ea]">
                <div>
                  <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                    Current Password
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                      New Password
                    </label>
                    <input
                      type="password"
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5b6e7d] mb-1">
                      Confirm New
                    </label>
                    <input
                      type="password"
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#dce5ea] bg-white text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[#eef3f6] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#0f172a] inline-flex items-center gap-1.5">
                <Feather className="w-3.5 h-3.5 text-[#0f766e]" />
                Lite / Low-Data Mode
              </div>
              <div className="text-[11px] text-[#5b6e7d]">
                Disables heavy animations, switches to lighter street tiles, and reduces cellular data usage on budget phones.
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggleLiteMode()}
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap ${
                liteMode
                  ? 'bg-[#0f766e] border-[#0f766e] text-white'
                  : 'bg-white border-[#dce5ea] text-[#12334b] hover:bg-[#f4f7f9]'
              }`}
            >
              {liteMode ? 'Enabled' : 'Off'}
            </button>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-[#dce5ea] text-xs font-semibold text-[#475569] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="px-4 py-2 rounded-lg bg-[#0f766e] hover:bg-[#0d625b] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
