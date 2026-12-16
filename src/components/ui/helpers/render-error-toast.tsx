interface Props {
  message?: string;
}
export default function RenderErrorToast(props: Props) {
  const { message } = props;
  return (
    <div className="w-full flex flex-row items-center justify-center">
      <div className="flex flex-row items-center justify-center w-fit gap-2.5 bg-surface px-4 py-3 rounded-full shadow-modal ring-1 ring-hairline">
        <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full bg-danger" />
        <p className="text-sm font-medium text-danger text-center">
          {message ?? "Something went wrong! Try again."}
        </p>
      </div>
    </div>
  );
}
