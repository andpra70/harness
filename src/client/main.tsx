import React from 'react'
import { createRoot } from 'react-dom/client'
import Harness from './harness/Console'
import './style.css'

createRoot(document.getElementById('root')!).render(<Harness />)
