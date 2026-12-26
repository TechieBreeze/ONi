import { useEffect, useRef } from "react"
import { useNavigate } from "react-router-dom"
import type { Dialog, TextField } from "mdui"
import { useAuthStore } from "../../stores/useAuthStore"

export default function LoginDialog() {
  const navigate = useNavigate()
  const endpoint = useAuthStore((s) => s.endpoint)
  const setEndpoint = useAuthStore((s) => s.setEndpoint)
  const setToken = useAuthStore((s) => s.setToken)

  const dialogRef = useRef<Dialog>(null)
  const endpointRef = useRef<TextField>(null)
  const tokenRef = useRef<TextField>(null)

  const handleLogin = () => {
    const endpointEl = endpointRef.current
    const tokenEl = tokenRef.current

    if (!endpointEl || !tokenEl) return

    const ep = endpointEl.value
    const tk = tokenEl.value

    if (!ep || !tk) {
      endpointEl?.reportValidity()
      tokenEl?.reportValidity()
    } else {
      setEndpoint(ep)
      setToken(tk)
      location.reload()
    }
  }

  const handleGuestWorld3d = () => {
    if (dialogRef.current) {
      dialogRef.current.open = false
    }
    navigate("/world3d")
  }

  useEffect(() => {
    // Open dialog on mount
    if (dialogRef.current) {
      dialogRef.current.open = true
    }
  }, [])

  return (
    <mdui-dialog
      ref={dialogRef}
      icon="person"
      id="dialog-login"
      headline="ONi 身份认证"
    >
      <div
        id="dialog-login-text"
        className="opacity-80 mb-4"
      >
        欢迎来到 ONi！请输入后端地址和令牌来登录，或直接免登录进入 3D 视界。
      </div>
      <mdui-text-field
        ref={endpointRef}
        helper="示例：localhost:5600 或 oni.example.com（HTTPS 页面自动使用 WSS）"
        icon="dns"
        required
        clearable
        id="dialog-login-input-endpoint"
        label="后端地址"
        className="mb-2"
        value={endpoint || window.location.host}
      ></mdui-text-field>
      <mdui-text-field
        ref={tokenRef}
        icon="key"
        required
        clearable
        id="dialog-login-input-token"
        label="令牌"
      ></mdui-text-field>
      <mdui-button variant="text" slot="action" onClick={handleGuestWorld3d}>
        免登录看 3D 视界
      </mdui-button>
      <mdui-button id="dialog-login-button" slot="action" onClick={handleLogin}>
        登录
      </mdui-button>
    </mdui-dialog>
  )
}
