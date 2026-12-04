import { Plus, X } from "lucide-react";

const MAX_CC_EMAILS = 5;

/** Extra email rows that receive a copy (CC) of the author's mails. */
export const CcEmailsInput = ({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) => (
  <div className="space-y-2">
    {value.map((email, i) => (
      <div key={i} className="flex items-center gap-2">
        <input type="email" value={email} placeholder={`CC email ${i + 1}`}
          onChange={(e) => onChange(value.map((v, j) => (j === i ? e.target.value : v)))}
          className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
        <button type="button" aria-label="Remove email" onClick={() => onChange(value.filter((_, j) => j !== i))}
          className="rounded-lg p-2 text-gray-400 hover:text-red-600"><X className="h-4 w-4" /></button>
      </div>
    ))}
    {value.length < MAX_CC_EMAILS && (
      <button type="button" onClick={() => onChange([...value, ""])}
        className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline">
        <Plus className="h-4 w-4" /> Add another email (CC)
      </button>
    )}
    {value.length > 0 && <p className="text-xs text-gray-400">These addresses get a copy of every mail sent to the author.</p>}
  </div>
);
