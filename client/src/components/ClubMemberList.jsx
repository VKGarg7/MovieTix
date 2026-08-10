import React from "react";

const ClubMemberList = ({ members, emptyLabel }) => {
  if (members.length === 0) {
    return <p className="text-[11px] text-gray-500 px-1 py-2">{emptyLabel}</p>;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {members.map((member) => (
        <div key={member._id} className="flex items-center gap-2 px-1 py-1">
          <div className="w-6 h-6 rounded-full bg-gradient-to-br from-primary/60 to-nebula-violet/60 flex items-center justify-center text-[10px] font-semibold shrink-0">
            {(member.name || "A").charAt(0).toUpperCase()}
          </div>
          <p className="text-xs text-gray-200">{member.name}</p>
        </div>
      ))}
    </div>
  );
};

export default ClubMemberList;
