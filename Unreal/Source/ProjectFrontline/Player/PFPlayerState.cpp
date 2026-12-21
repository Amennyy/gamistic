#include "Player/PFPlayerState.h"

#include "Net/UnrealNetwork.h"

APFPlayerState::APFPlayerState()
{
	bReplicates = true;
}

void APFPlayerState::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(APFPlayerState, Team);
	DOREPLIFETIME(APFPlayerState, Kills);
	DOREPLIFETIME(APFPlayerState, Deaths);
	DOREPLIFETIME(APFPlayerState, Callsign);
}

void APFPlayerState::SetTeam(EPFTeam NewTeam)
{
	if (HasAuthority())
	{
		Team = NewTeam;
	}
}

void APFPlayerState::AddKill()
{
	if (HasAuthority())
	{
		Kills += 1;
	}
}

void APFPlayerState::AddDeath()
{
	if (HasAuthority())
	{
		Deaths += 1;
	}
}
