import { localTimestamp, toDateInput } from '../lib/time'
import type { StatsFields } from '../lib/validation'

interface Props {
  fields: StatsFields
  onChange: (f: StatsFields) => void
}

/** `value` is null until the user edits it, so an untouched date is saved back exactly as it was. */
export function DateInput({ loggedAt, value, onChange }: { loggedAt?: string; value: string | null; onChange: (v: string) => void }) {
  return (
    <label className="span-2">
      Date played
      <input
        type="datetime-local"
        value={value ?? toDateInput(loggedAt ?? localTimestamp())}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

export function LevelTimeInputs({ fields, onChange }: Props) {
  return (
    <>
      <label>
        Level reached
        <input
          type="number"
          min={1}
          inputMode="numeric"
          value={fields.level}
          onChange={(e) => onChange({ ...fields, level: e.target.value })}
          required
        />
      </label>
      <label>
        Time (hh:mm:ss)
        <input
          placeholder="00:45:19"
          value={fields.time}
          onChange={(e) => onChange({ ...fields, time: e.target.value })}
          required
        />
      </label>
    </>
  )
}
