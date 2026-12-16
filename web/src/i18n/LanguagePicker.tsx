import { Globe } from 'lucide-react'
import { chooseDevice, deviceChoice, tr, useLanguage, type LanguagePreference } from './locale'
import './language.css'

export function LanguagePicker() {
  useLanguage()
  const options = { auto: tr('跟随系统'), en: 'English', 'zh-CN': '简体中文' }
  return (
    <label className="login-language">
      <Globe size={15} aria-hidden />
      <select aria-label={tr('语言')} defaultValue={deviceChoice()}
        onChange={event => chooseDevice(event.target.value as LanguagePreference)}>
        {Object.entries(options).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
  )
}
