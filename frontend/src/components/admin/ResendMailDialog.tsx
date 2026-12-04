import { useState } from "react";
import toast from "react-hot-toast";
import { Loader2, X } from "lucide-react";
import { apiJson } from "@/services/api";
import type { Submission } from "@/types";
import { Button } from "@/components/ui/button";

const ITEMS = [
  { id: "notice", label: "Publication notice (article link + DOI)" },
  { id: "certificate", label: "Certificate (PDF)" },
  { id: "invoice", label: "Invoice (PDF)" },
  { id: "paper", label: "Published paper (download link)" }
] as const;

export const ResendMailDialog = ({ article, onClose }: { article: Submission; onClose: () => void }) => {
  const [to, setTo] = useState(article.authorEmail ?? "");
  const [message, setMessage] = useState("");
  const [picked, setPicked] = useState({ notice: false, certificate: false, invoice: false, paper: false });
  const [sending, setSending] = useState(false);
  const nothingPicked = !Object.values(picked).some(Boolean);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      await apiJson(`/submissions/${encodeURIComponent(article.id)}/resend-mail`, {
        method: "POST",
        body: JSON.stringify({ to: to.trim(), message: message.trim(), ...picked })
      });
      toast.success(`Mail sent to ${to.trim()}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
          <h2 className="font-heading text-lg font-semibold text-gray-900">Resend mail</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <form onSubmit={(e) => void send(e)} className="space-y-4 px-6 py-5">
          <p className="text-xs text-gray-500">{article.id} · {article.authorName}</p>
          <label className="block text-sm font-medium text-gray-700">
            Send to
            <input type="email" required value={to} onChange={(e) => setTo(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium text-gray-700">What to send</legend>
            {ITEMS.map((item) => (
              <label key={item.id} className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={picked[item.id]}
                  onChange={(e) => setPicked((p) => ({ ...p, [item.id]: e.target.checked }))} />
                {item.label}
              </label>
            ))}
          </fieldset>
          <label className="block text-sm font-medium text-gray-700">
            Message <span className="font-normal text-gray-400">(optional)</span>
            <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={sending || nothingPicked}>
              {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send mail
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
