import React from 'react'
import { createRoot } from 'react-dom/client'
import Harness from '../harness/ui/Console'
import Explorer from './onnx/Explorer'
import './style.css'

createRoot(document.getElementById('root')!).render(
  location.pathname.replace(/\/$/, '') === import.meta.env.BASE_URL + 'harness' ? <Harness /> : <Explorer />,
)
