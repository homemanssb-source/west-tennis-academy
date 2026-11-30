// 회원 로그인은 없어졌다. 예전 /login 주소로 들어오면 첫 화면(직원 로그인 선택)으로 보낸다.
import { redirect } from 'next/navigation'

export default function LoginPage() {
  redirect('/')
}
