import { Icon } from "./Icons";

type Props = {
  disabled?: boolean;
  loading?: boolean;
  type?: "submit" | "button";
  onClick?: () => void;
  className?: string;
};

export default function SendButton({ disabled, loading, type = "submit", onClick, className = "" }: Props) {
  return (
    <button
      type={type}
      className={`send-btn ${className}`}
      disabled={disabled || loading}
      onClick={onClick}
      aria-label="Send message"
      title="Send"
    >
      {loading ? (
        <span className="send-btn-spinner" aria-hidden="true" />
      ) : (
        <Icon name="send" size={18} />
      )}
    </button>
  );
}
