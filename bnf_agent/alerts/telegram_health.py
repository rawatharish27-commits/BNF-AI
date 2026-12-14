import os, json, urllib.request, urllib.parse
class TelegramHealthTransport:
    """Optional delivery for application/data-health messages only."""
    ALLOWED={"ENGINE_HEALTH","DATA_WARNING","BACKUP_STATUS"}
    def __init__(self,token=None,chat_id=None):
        self.token=token or os.getenv("BNF_TELEGRAM_BOT_TOKEN")
        self.chat_id=chat_id or os.getenv("BNF_TELEGRAM_CHAT_ID")
    def send(self,kind,message,timeout=10):
        if kind not in self.ALLOWED: raise ValueError("only operational health notifications are permitted")
        if not self.token or not self.chat_id: return {"status":"NOT_CONFIGURED"}
        body=urllib.parse.urlencode({"chat_id":self.chat_id,"text":f"[BNF {kind}] {message}"}).encode()
        req=urllib.request.Request(f"https://api.telegram.org/bot{self.token}/sendMessage",data=body,method="POST")
        try:
            with urllib.request.urlopen(req,timeout=timeout) as response:
                result=json.loads(response.read().decode())
            return {"status":"SENT" if result.get("ok") else "FAILED","provider_result":result}
        except Exception as exc:
            return {"status":"FAILED","error":type(exc).__name__}
