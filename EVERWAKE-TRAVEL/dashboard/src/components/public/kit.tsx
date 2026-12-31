'use client';
import type { InputHTMLAttributes } from 'react';
export { FileField, Form, Spin, Submit, lighter, useLang, useT } from '../client';
/** a labelled input for the client forms on public pages */
export function In_({ label, hint, className = '', ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) { return <label className="field"><span className="label">{label}</span><input className={`input ${className}`} {...p} />{hint && <span className="hint">{hint}</span>}</label>; }
